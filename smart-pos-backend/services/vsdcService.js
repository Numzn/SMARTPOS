const axios = require('axios')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const prisma = require('../lib/prisma')
const endpointAdapter = require('../lib/vsdc-gateway/endpointAdapter')
const zraDevice = require('../lib/zraDevice')
const { currentTenantId } = require('../lib/tenantContext')

/**
 * VSDC Service - Enhanced implementation based on VSDC API Specification v1.0.8
 * Reference: Section 4.1 (Authentication) & Section 4.2 (Initialization)
 * 
 * This service handles all communication with ZRA's VSDC system
 *
 * One connection per business (see lib/zraDevice.js). The exported `vsdcService` is the original
 * business's connection (server settings) and, through makeTenantAware() below, forwards every call
 * to the connection of whichever business the current request is for. Code that imports it
 * does not change: it always talks to the right device, or fails with ZRA_NOT_CONFIGURED.
 */

// The original business: the server's own settings.
function serverSettings() {
  return {
    baseURL: process.env.VSDC_URL || 'http://localhost:8090', // Default to mock-vsdc-server (npm run mock-vsdc)
    basePath: process.env.VSDC_BASE_PATH || '',
    username: process.env.VSDC_USERNAME,
    password: process.env.VSDC_PASSWORD,
    tpin: process.env.BUSINESS_TPIN,
    bhfId: process.env.BRANCH_ID || '000',
  }
}

class VSDCService {
  constructor(settings = serverSettings(), { tenantId = null } = {}) {
    this.baseURL = settings.baseURL
    this.basePath = settings.basePath || ''
    this.username = settings.username
    this.password = settings.password
    this.tpin = settings.tpin
    this.bhfId = settings.bhfId
    // A business's own device always has the serial ZRA gave it; the server's device may derive one.
    this.isTenantDevice = Boolean(tenantId)
    this.configuredSerial = settings.dvcSrlNo || null
    this.sessionFile = tenantId ? `vsdc-session-${String(tenantId).replace(/[^A-Za-z0-9_-]/g, '_')}.json` : 'vsdc-session.json'
    this.sessionToken = null
    this.sessionExpiry = null
    this.isInitialized = false
    
    // VSDC API endpoints as per specification
    this.endpoints = {
      login: '/api/login',
      ping: '/api/ping',
      initialize: '/api/initialize',
      initializePdf: '/initializer/selectInitInfo',
      itemSave: '/api/items/save',
      stockSave: '/api/stock/save',
      stockSync: '/api/stock/sync',
      branchSave: '/api/branch/save',
      branchGet: '/api/branch/get',
      invoiceSubmit: '/api/invoice/submit',
      codesGet: '/api/codes/get'
    }
  }

  /**
   * VSDC Authentication - Section 4.1 (Enhanced for 100% compliance)
   * Authenticates with VSDC system and obtains session token with session ID
   */
  async authenticate() {
    try {
      console.log('🔐 Authenticating with VSDC...')
      
      const authPayload = {
        tpin: this.tpin,
        bhfId: this.bhfId,
        dvcSrlNo: await this.getDeviceSerial(),
        userId: this.username,
        userPwd: this.password
      }

      const response = await axios.post(`${this.baseURL}${this.endpoints.login}`, authPayload, {
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'SmartPOS-Zambia/1.0',
          'X-Request-ID': this.generateRequestId()
        },
        timeout: 30000
      })

      if (response.data.resultCd === '000') {
        // Enhanced session management as per VSDC spec
        this.sessionToken = response.data.sessionToken
        this.sessionId = response.data.sessionId || this.generateSessionId()
        this.sessionExpiry = new Date(Date.now() + (8 * 60 * 60 * 1000)) // 8 hours
        this.lastActivity = new Date()
        
        // Handle VSDC resultDt timestamp as per PDF specification
        if (response.data.resultDt) {
          this.lastResultTimestamp = response.data.resultDt
          console.log(`📅 VSDC Result Timestamp: ${response.data.resultDt}`)
        }
        
        // Save session to file for persistence
        await this.saveSessionToFile()
        
        console.log(`✅ VSDC Authentication successful - Session ID: ${this.sessionId}`)
        return {
          success: true,
          sessionToken: this.sessionToken,
          sessionId: this.sessionId,
          expiry: this.sessionExpiry,
          resultTimestamp: this.lastResultTimestamp,
          message: 'Authentication successful'
        }
      } else {
        throw new Error(`Authentication failed: ${response.data.resultMsg}`)
      }
    } catch (error) {
      console.error('❌ VSDC Authentication failed:', error.message)
      return {
        success: false,
        error: error.message,
        code: error.response?.data?.resultCd || 'AUTH_ERROR'
      }
    }
  }

  /**
   * Enhanced VSDC System Initialization - Section 4.2 (100% compliant)
   * Initializes connection with session recovery and validates system readiness
   */
  async initialize() {
    try {
      console.log('🚀 Initializing VSDC connection...')
      
      // Step 1: Try to recover existing session
      let sessionIsGood = false
      const sessionRecovered = await this.loadSessionFromFile()
      if (sessionRecovered) {
        console.log('♻️ Recovered existing VSDC session')
        
        // Verify session is still valid with health check
        const health = await this.healthCheck()
        if (health.connected && health.sessionValid) {
          if (await this.isDeviceReady()) {
            this.isInitialized = true
            console.log('✅ VSDC System initialized with recovered session')
            return {
              success: true,
              message: 'VSDC system initialized with recovered session',
              sessionRecovered: true,
              timestamp: new Date().toISOString()
            }
          }
          // Signed in, but this device has never been initialised (a "Test connection" signs in first).
          // Reporting success here would leave nothing saved, so carry on and initialise it.
          console.log('🔧 Session is good but the device is not initialised yet; initialising it')
          sessionIsGood = true
        } else {
          console.log('🔄 Recovered session invalid, re-authenticating...')
        }
      }
      
      // Step 2: Ping VSDC system
      const pingResult = await this.ping()
      if (!pingResult.success) {
        throw new Error('VSDC system not reachable')
      }

      // Step 3: Authenticate (not needed when the recovered session is already good)
      if (!sessionIsGood) {
        const authResult = await this.authenticate()
        if (!authResult.success) {
          throw new Error(`Authentication failed: ${authResult.error}`)
        }
      }

      // Step 4: Initialize system data
      const initPayload = {
        tpin: this.tpin,
        bhfId: this.bhfId,
        dvcSrlNo: await this.getDeviceSerial()
      }

      const response = await this.makeAuthenticatedRequest('POST', endpointAdapter.path('initialize'), initPayload)
      
      if (response.success && response.data.resultCd === '000') {
        await this.persistDeviceFromInit(initPayload, response.data)
        this.isInitialized = true
        console.log('✅ VSDC System initialized successfully')
        
        return {
          success: true,
          message: 'VSDC system initialized',
          systemInfo: response.data,
          sessionRecovered: false,
          timestamp: new Date().toISOString()
        }
      } else {
        throw new Error(`Initialization failed: ${response.data?.resultMsg || 'Unknown error'}`)
      }
    } catch (error) {
      console.error('❌ VSDC Initialization failed:', error.message)
      this.isInitialized = false
      return {
        success: false,
        error: error.message,
        code: 'INIT_ERROR'
      }
    }
  }

  /**
   * Health check - Section 4.2
   * Pings VSDC system to check connectivity
   */
  async ping() {
    try {
      const response = await axios.get(`${this.baseURL}${this.endpoints.ping}`, {
        timeout: 10000,
        headers: {
          'User-Agent': 'SmartPOS-Zambia/1.0'
        }
      })

      return {
        success: true,
        status: response.status,
        message: 'VSDC system is reachable',
        timestamp: new Date().toISOString()
      }
    } catch (error) {
      console.error('❌ VSDC Ping failed:', error.message)
      return {
        success: false,
        error: error.message,
        message: 'VSDC system unreachable'
      }
    }
  }

  /**
   * Enhanced session management - VSDC Section 4.1.3
   */
  async getValidToken() {
    // Check if current token is still valid
    if (this.sessionToken && this.sessionExpiry && new Date() < this.sessionExpiry) {
      console.log('🔐 Using existing valid session token')
      return this.sessionToken
    }

    // Token expired or doesn't exist, authenticate
    console.log('🔄 Session expired or missing, re-authenticating...')
    const authResult = await this.authenticate()
    
    if (!authResult.success) {
      throw new Error('Failed to obtain valid session token')
    }

    return this.sessionToken
  }

  /**
   * Enhanced authenticated request with retry mechanism
   */
  async makeAuthenticatedRequest(method, endpoint, data = null, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const token = await this.getValidToken()
        
        const config = {
          method: method.toUpperCase(),
          url: `${this.baseURL}${endpoint}`,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            'X-Session-ID': this.sessionId || '',
            'X-TPIN': this.tpin,
            'X-Branch-ID': this.bhfId
          },
          timeout: 30000, // 30 second timeout
          validateStatus: status => status < 500 // Don't throw on 4xx errors
        }

        if (data) {
          config.data = data
        }

        console.log(`📡 ${method.toUpperCase()} ${endpoint} (attempt ${attempt}/${maxRetries})`)
        const response = await axios(config)

        // Handle VSDC specific error responses
        if (response.data && response.data.resultCd) {
          if (response.data.resultCd === '000') {
            return {
              success: true,
              data: response.data,
              statusCode: response.status
            }
          } else {
            // VSDC error codes
            const errorMsg = this.getVSDCErrorMessage(response.data.resultCd, response.data.resultMsg)
            
            // Session expired errors - retry with new token
            if (response.data.resultCd === '003') {
              console.log('🔄 Session expired, clearing token and retrying...')
              this.sessionToken = null
              this.sessionExpiry = null
              continue
            }

            return {
              success: false,
              error: errorMsg,
              errorCode: response.data.resultCd,
              data: response.data
            }
          }
        }

        // Non-VSDC response format
        return {
          success: response.status >= 200 && response.status < 300,
          data: response.data,
          statusCode: response.status
        }

      } catch (error) {
        console.error(`❌ Request failed (attempt ${attempt}/${maxRetries}):`, error.message)
        
        if (attempt === maxRetries) {
          return {
            success: false,
            error: error.message,
            errorCode: error.code || 'NETWORK_ERROR'
          }
        }

        // Exponential backoff
        const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000)
        console.log(`⏳ Retrying in ${delay}ms...`)
        await new Promise(resolve => setTimeout(resolve, delay))
      }
    }
  }

  /**
   * VSDC Error Code Translation - Section 12
   */
  getVSDCErrorMessage(resultCd, resultMsg) {
    const errorCodes = {
      '000': 'Success',
      '001': 'Invalid request format',
      '002': 'Authentication failed - Invalid credentials',
      '003': 'Session expired - Please re-authenticate',
      '004': 'Invalid TPIN - Business not registered',
      '005': 'Invalid Branch ID - Branch not found',
      '006': 'Invalid item code',
      '007': 'Duplicate transaction',
      '008': 'Invalid date format',
      '009': 'Invalid amount',
      '010': 'Item not found',
      '901': 'System error - VSDC internal error',
      '902': 'Database error - Data persistence failed',
      '903': 'Network error - Communication failure'
    }

    const standardMsg = errorCodes[resultCd] || `Unknown error code: ${resultCd}`
    return resultMsg ? `${standardMsg} - ${resultMsg}` : standardMsg
  }

  /**
   * Connection health check with enhanced diagnostics
   */
  async healthCheck() {
    try {
      console.log('🏥 Running VSDC health check...')
      
      const startTime = Date.now()
      const response = await this.makeAuthenticatedRequest('GET', this.endpoints.ping)
      const responseTime = Date.now() - startTime

      const health = {
        connected: response.success,
        responseTime: responseTime,
        timestamp: new Date().toISOString(),
        endpoint: `${this.baseURL}${this.endpoints.ping}`,
        sessionValid: !!this.sessionToken && new Date() < this.sessionExpiry,
        vsdcVersion: response.data?.version || 'Unknown'
      }

      if (response.success) {
        console.log(`✅ VSDC healthy - ${responseTime}ms response time`)
      } else {
        console.log(`❌ VSDC unhealthy - ${response.error}`)
        health.error = response.error
      }

      return health
    } catch (error) {
      console.error('❌ Health check failed:', error.message)
      return {
        connected: false,
        error: error.message,
        timestamp: new Date().toISOString()
      }
    }
  }

  /**
   * Enhanced authentication with session persistence
   */
  async enhancedAuthenticate() {
    try {
      // First, try to authenticate normally
      const authResult = await this.authenticate()
      
      if (authResult.success) {
        // Normal authentication succeeded
        return authResult
      }

      // If normal authentication fails, try to recover session
      console.log('🔄 Normal authentication failed, attempting session recovery...')
      
      // Clear current session
      this.sessionToken = null
      this.sessionExpiry = null
      
      // Retry authentication
      return this.authenticate()
    } catch (error) {
      console.error('❌ Enhanced authentication failed:', error.message)
      return {
        success: false,
        error: error.message,
        code: 'AUTH_ERROR'
      }
    }
  }

  /**
   * Session persistence methods for 100% compliance
   */
  generateSessionId() {
    return `VSDC_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  }

  generateRequestId() {
    return `REQ_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`
  }

  async saveSessionToFile() {
    try {
      const sessionData = {
        sessionToken: this.sessionToken,
        sessionId: this.sessionId,
        sessionExpiry: this.sessionExpiry,
        lastActivity: this.lastActivity,
        tpin: this.tpin,
        bhfId: this.bhfId
      }
      
      const sessionPath = path.join(__dirname, '..', 'tmp', this.sessionFile)
      
      // Ensure tmp directory exists
      const tmpDir = path.dirname(sessionPath)
      if (!fs.existsSync(tmpDir)) {
        fs.mkdirSync(tmpDir, { recursive: true })
      }
      
      fs.writeFileSync(sessionPath, JSON.stringify(sessionData, null, 2))
      console.log('💾 Session saved to file')
    } catch (error) {
      console.warn('⚠️ Failed to save session to file:', error.message)
    }
  }

  async loadSessionFromFile() {
    try {
      const sessionPath = path.join(__dirname, '..', 'tmp', this.sessionFile)
      
      if (!fs.existsSync(sessionPath)) {
        return false
      }
      
      const sessionData = JSON.parse(fs.readFileSync(sessionPath, 'utf8'))

      // A saved session belongs to one tax number and branch; never reuse it for another device.
      if (sessionData.tpin !== this.tpin || sessionData.bhfId !== this.bhfId) {
        return false
      }
      
      // Check if session is still valid
      const expiry = new Date(sessionData.sessionExpiry)
      if (expiry > new Date()) {
        this.sessionToken = sessionData.sessionToken
        this.sessionId = sessionData.sessionId
        this.sessionExpiry = expiry
        this.lastActivity = new Date(sessionData.lastActivity)
        
        console.log('📂 Session loaded from file')
        return true
      } else {
        // Session expired, remove file
        fs.unlinkSync(sessionPath)
        console.log('🗑️ Expired session file removed')
        return false
      }
    } catch (error) {
      console.warn('⚠️ Failed to load session from file:', error.message)
      return false
    }
  }

  /**
   * Role-based authentication check
   */
  async validateUserPermissions(userId, requiredRole = 'USER') {
    try {
      const permissionCheck = {
        tpin: this.tpin,
        bhfId: this.bhfId,
        userId: userId,
        requiredRole: requiredRole
      }

      const response = await this.makeAuthenticatedRequest('POST', '/api/auth/permissions', permissionCheck)
      
      return {
        success: response.success,
        hasPermission: response.data?.hasPermission || false,
        userRole: response.data?.userRole,
        permissions: response.data?.permissions || []
      }
    } catch (error) {
      console.error('❌ Permission validation failed:', error.message)
      return {
        success: false,
        hasPermission: false,
        error: error.message
      }
    }
  }

  /**
   * Enhanced initialization with session recovery
   */
  async enhancedInitialize() {
    try {
      console.log('🔄 Enhanced initialization started')
      
      // First, try to initialize normally
      const initResult = await this.initialize()
      
      if (initResult.success) {
        // Normal initialization succeeded
        return initResult
      }

      // If normal initialization fails, try to recover session and re-initialize
      console.log('🔄 Normal initialization failed, attempting session recovery...')
      
      // Load session from file
      const sessionLoaded = await this.loadSessionFromFile()
      
      if (sessionLoaded) {
        console.log('📂 Session loaded from file, retrying initialization...')
        
        // Retry initialization
        return this.initialize()
      } else {
        console.log('❌ Failed to recover session, initialization aborted')
        return {
          success: false,
          error: 'Initialization failed - Unable to recover session',
          code: 'INIT_ERROR'
        }
      }
    } catch (error) {
      console.error('❌ Enhanced initialization failed:', error.message)
      return {
        success: false,
        error: error.message,
        code: 'INIT_ERROR'
      }
    }
  }

  /**
   * Check if current session is valid
   */
  isSessionValid() {
    return this.sessionToken && 
           this.sessionExpiry && 
           new Date() < this.sessionExpiry
  }

  /**
   * Get device serial number
   * Uses system MAC address as unique identifier
   */
  /**
   * Stable device serial (Section 4.1).
   * Priority: explicit DVC_SRL_NO env → deterministic hash of tpin+bhfId.
   * Never random: a changing serial creates duplicate vsdc_devices rows and
   * breaks initialization status.
   */
  async getDeviceSerial() {
    if (this.configuredSerial) {
      return this.configuredSerial
    }
    if (process.env.DVC_SRL_NO) {
      return process.env.DVC_SRL_NO
    }
    if (this._deviceSerial) {
      return this._deviceSerial
    }
    const seed = `${this.tpin || 'NOTPIN'}:${this.bhfId || '000'}`
    this._deviceSerial = crypto
      .createHash('sha256')
      .update(seed)
      .digest('hex')
      .slice(0, 12)
      .toUpperCase()
    return this._deviceSerial
  }

  /**
   * Extract cryptographic keys from VSDC init response (flat or nested shapes).
   */
  extractInitKeys(data) {
    const info = data?.data?.info || data?.info || data
    return {
      intrlKey: info.intrlKey || info.intrlData || null,
      signKey: info.signKey || null,
      cmcKey: info.cmcKey || null,
      sdicId: info.sdicId || info.sdcId || null,
      mrcNo: info.mrcNo || null,
    }
  }

  async persistDeviceFromInit(initPayload, responseData) {
    const keys = this.extractInitKeys(responseData)
    const tpin = initPayload.tpin || this.tpin
    const bhfId = initPayload.bhfId || this.bhfId
    const dvcSrlNo = initPayload.dvcSrlNo

    await prisma.vsdcDevice.upsert({
      where: {
        tpin_bhfId_dvcSrlNo: { tpin, bhfId, dvcSrlNo },
      },
      create: {
        tpin,
        bhfId,
        dvcSrlNo,
        sdicId: keys.sdicId,
        mrcNo: keys.mrcNo,
        intrlKey: keys.intrlKey,
        signKey: keys.signKey,
        cmcKey: keys.cmcKey,
        initialized: true,
        initResponse: responseData,
      },
      update: {
        sdicId: keys.sdicId,
        mrcNo: keys.mrcNo,
        intrlKey: keys.intrlKey,
        signKey: keys.signKey,
        cmcKey: keys.cmcKey,
        initialized: true,
        initResponse: responseData,
      },
    })
  }

  /** Which stored device row is this connection's. A business's own device is pinned by serial too. */
  async deviceKey() {
    const key = { tpin: this.tpin, bhfId: this.bhfId }
    if (this.isTenantDevice) key.dvcSrlNo = await this.getDeviceSerial()
    return key
  }

  async isDeviceReady() {
    try {
      const device = await prisma.vsdcDevice.findFirst({
        where: { ...(await this.deviceKey()), initialized: true },
        orderBy: { updatedAt: 'desc' },
      })
      return Boolean(device)
    } catch (error) {
      console.warn('[vsdcService] isDeviceReady check failed:', error.message)
      return this.isInitialized
    }
  }

  async getDeviceStatus() {
    const select = {
      id: true,
      tpin: true,
      bhfId: true,
      dvcSrlNo: true,
      sdicId: true,
      mrcNo: true,
      initialized: true,
      createdAt: true,
      updatedAt: true,
    }

    // Prefer an initialized device; only fall back to newest (any state)
    // so a half-finished login row never masks a ready device.
    const key = await this.deviceKey()
    let device = await prisma.vsdcDevice.findFirst({
      where: { ...key, initialized: true },
      orderBy: { updatedAt: 'desc' },
      select,
    })

    if (!device) {
      device = await prisma.vsdcDevice.findFirst({
        where: key,
        orderBy: { updatedAt: 'desc' },
        select,
      })
    }

    return {
      initialized: Boolean(device?.initialized),
      tpin: device?.tpin || this.tpin,
      bhfId: device?.bhfId || this.bhfId,
      dvcSrlNo: device?.dvcSrlNo || null,
      sdicId: device?.sdicId || null,
      mrcNo: device?.mrcNo || null,
      lastInitializedAt: device?.updatedAt || null,
    }
  }

  async ensureDeviceInitialized() {
    if (await this.isDeviceReady()) {
      this.isInitialized = true
      return { success: true, message: 'VSDC device already initialized' }
    }
    return this.initialize()
  }

  formatVsdcDateTime(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date)
    const pad = (n) => String(n).padStart(2, '0')
    return (
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
      `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
    )
  }

  // yyyyMMdd (date only, no time) — the format saveStockItems' ocrnDt uses
  // per the spec's own sample ("ocrnDt": "20240509"), distinct from the
  // yyyyMMddHHmmss format most other endpoints use.
  formatVsdcDate(date = new Date()) {
    return this.formatVsdcDateTime(date).slice(0, 8)
  }

  /**
   * Submit stock IO to VSDC — POST /stock/saveStockItems (Section 6.14).
   * Payload shape confirmed directly against the spec's own request sample
   * (vsdc-extracted.txt) — corrected 2026-08-12: the previous version sent
   * itemCd/qty as flat top-level fields with no itemList wrapper and was
   * missing several required top-level fields (orgSarNo, regTyCd,
   * totTaxblAmt/totTaxAmt/totAmt), which a real ZRA sandbox would reject
   * outright. stockPayload's pkgUnitCd/qtyUnitCd/vatCatCd/prc/splyAmt/
   * taxblAmt/taxAmt/totAmt are expected pre-resolved by the caller (see
   * services/stockSyncService.js toVsdcPayload) — this method only shapes
   * and sends the wire payload, it doesn't resolve business defaults.
   */
  async submitStockIo(stockPayload) {
    const ready = await this.ensureDeviceInitialized()
    if (!ready.success) {
      throw new Error(ready.error || 'VSDC not initialized')
    }

    const qty = stockPayload.qty ?? stockPayload.quantity ?? 0
    const prc = stockPayload.prc ?? stockPayload.unitCost ?? 0
    const splyAmt = stockPayload.splyAmt ?? Number((qty * prc).toFixed(2))
    const taxblAmt = stockPayload.taxblAmt ?? splyAmt
    const taxAmt = stockPayload.taxAmt ?? 0
    const totAmt = stockPayload.totAmt ?? splyAmt
    const sarTyCd = stockPayload.sarTyCd || stockPayload.vsdcCode || '11'

    const vsdcBody = {
      tpin: this.tpin,
      bhfId: this.bhfId,
      sarNo: stockPayload.sarNo || stockPayload.referenceId || stockPayload.movementId,
      orgSarNo: stockPayload.orgSarNo ?? 0,
      regTyCd: stockPayload.regTyCd || 'M', // Manual — CIS-originated, not retrieved via getPurchase (§6.11)
      custTpin: stockPayload.custTpin ?? null,
      custNm: stockPayload.custNm ?? null,
      custBhfId: stockPayload.custBhfId ?? null,
      sarTyCd,
      ocrnDt: stockPayload.ocrnDt || this.formatVsdcDate(stockPayload.occurredAt || new Date()),
      totItemCnt: 1,
      totTaxblAmt: taxblAmt,
      totTaxAmt: taxAmt,
      totAmt,
      remark: stockPayload.remark ?? null,
      regrId: 'SYSTEM',
      regrNm: 'SYSTEM',
      modrId: 'SYSTEM',
      modrNm: 'SYSTEM',
      itemList: [
        {
          itemSeq: 1,
          itemCd: stockPayload.itemCd,
          itemClsCd: stockPayload.itemClsCd ?? null,
          itemNm: stockPayload.itemNm ?? null,
          pkgUnitCd: stockPayload.pkgUnitCd,
          qty,
          qtyUnitCd: stockPayload.qtyUnitCd,
          prc,
          splyAmt,
          taxblAmt,
          vatCatCd: stockPayload.vatCatCd,
          taxAmt,
          totAmt,
        },
      ],
    }

    const response = await this.makeAuthenticatedRequest(
      'POST',
      endpointAdapter.path('stockItems'),
      vsdcBody
    )

    if (!response.success || response.data?.resultCd !== '000') {
      throw new Error(response.data?.resultMsg || 'VSDC stock save failed')
    }

    return response.data
  }

  /**
   * Submit resulting stock quantities to VSDC — POST
   * /stockMaster/saveStockMaster (Section 6.14). Spec dependency: this
   * should follow every saveStockItems call, carrying the *remaining*
   * quantity (rsdQty) per item, not a delta. Field name confirmed against
   * the spec's own request sample: stockItemList, not itemList (a
   * previous, now-removed caller sent the wrong field name here).
   */
  async submitStockMaster(items) {
    const ready = await this.ensureDeviceInitialized()
    if (!ready.success) {
      throw new Error(ready.error || 'VSDC not initialized')
    }

    const vsdcBody = {
      tpin: this.tpin,
      bhfId: this.bhfId,
      regrId: 'SYSTEM',
      regrNm: 'SYSTEM',
      modrId: 'SYSTEM',
      modrNm: 'SYSTEM',
      stockItemList: (items || []).map((item) => ({ itemCd: item.itemCd, rsdQty: item.rsdQty })),
    }

    const response = await this.makeAuthenticatedRequest(
      'POST',
      endpointAdapter.path('stockMaster'),
      vsdcBody
    )

    if (!response.success || response.data?.resultCd !== '000') {
      throw new Error(response.data?.resultMsg || 'VSDC stock master save failed')
    }

    return response.data
  }

  /**
   * Look up a submitted invoice by fiscal invoice number (reconciliation).
   */
  async lookupInvoiceByInvcNo(invcNo) {
    const ready = await this.ensureDeviceInitialized()
    if (!ready.success) {
      return { success: false, error: ready.error || 'VSDC not initialized' }
    }

    const response = await this.makeAuthenticatedRequest('POST', '/trnsSales/selectSales', {
      tpin: this.tpin,
      bhfId: this.bhfId,
      invcNo: Number(invcNo),
    })

    if (response.success && response.data?.resultCd === '000') {
      return { success: true, data: response.data }
    }

    return {
      success: false,
      code: response.data?.resultCd || response.code,
      error: response.data?.resultMsg || response.error || 'Invoice not found on VSDC',
    }
  }

  /**
   * Get current system status
   */
  getStatus() {
    return {
      isInitialized: this.isInitialized,
      isAuthenticated: this.isSessionValid(),
      sessionExpiry: this.sessionExpiry,
      baseURL: this.baseURL,
      tpin: this.tpin,
      branchId: this.bhfId
    }
  }

  /**
   * Cleanup and logout
   */
  async logout() {
    try {
      if (this.sessionToken) {
        // Attempt to logout from VSDC
        await this.makeAuthenticatedRequest('POST', '/api/logout')
      }
    } catch (error) {
      console.warn('⚠️ Logout warning:', error.message)
    } finally {
      this.sessionToken = null
      this.sessionExpiry = null
      this.isInitialized = false
      console.log('🔓 VSDC session cleared')
    }
  }
}

// How a business's own connection is built from its saved settings.
zraDevice.setFactory(
  (row, password) =>
    new VSDCService(
      {
        baseURL: row.baseUrl,
        basePath: row.basePath,
        username: row.username,
        password,
        tpin: row.tpin,
        bhfId: row.bhfId,
        dvcSrlNo: row.dvcSrlNo,
      },
      { tenantId: row.tenantId }
    )
)

// Fields that differ between businesses. On the exported connection they read and write the current
// business's own copy.
const PER_BUSINESS_FIELDS = [
  'baseURL', 'basePath', 'username', 'password', 'tpin', 'bhfId', 'isTenantDevice', 'configuredSerial',
  'sessionFile', 'sessionToken', 'sessionId', 'sessionExpiry', 'lastActivity', 'lastResultTimestamp',
  'isInitialized', '_deviceSerial',
]

function makeTenantAware(root) {
  const own = {}
  // The connection for whoever is asking: the server's own, or that business's. Never another's.
  const active = () => {
    const tenantId = currentTenantId()
    if (!tenantId || tenantId === zraDevice.ORIGINAL_WORKSPACE) return root
    return zraDevice.instanceFor(tenantId)
  }
  for (const field of PER_BUSINESS_FIELDS) {
    own[field] = root[field]
    delete root[field]
    Object.defineProperty(root, field, {
      configurable: true,
      enumerable: true,
      get() {
        const target = active()
        return target === root ? own[field] : target[field]
      },
      set(value) {
        const target = active()
        if (target === root) own[field] = value
        else target[field] = value
      },
    })
  }
  const proto = Object.getPrototypeOf(root)
  for (const name of Object.getOwnPropertyNames(proto)) {
    const fn = proto[name]
    if (name === 'constructor' || typeof fn !== 'function' || fn.constructor.name !== 'AsyncFunction') continue
    root[name] = async function (...args) {
      await zraDevice.prime(currentTenantId())
      return fn.apply(active(), args)
    }
  }
  root.prime = (tenantId = currentTenantId()) => zraDevice.prime(tenantId)
  return root
}

// Export singleton instance
const vsdcService = makeTenantAware(new VSDCService())

module.exports = vsdcService
