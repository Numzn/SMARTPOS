const prisma = require('../lib/prisma')
const vsdcService = require('./vsdcService')
const endpointAdapter = require('../lib/vsdc-gateway/endpointAdapter')
const zraCodesService = require('./zraCodesService')
const {
  markRegistrationSuccess,
  markRegistrationFailed,
  getProductClassification,
} = require('../lib/productRegistrationState')

/**
 * Enhanced Item Management Service for 100% ZRA Compliance
 * Implements VSDC API Section 6 (Item Management) with full field compliance
 */
class ItemManagementService {
  constructor() {
    this.maxRetries = 3
    this.retryDelay = 1000
  }

  /**
   * Save/Update item in VSDC system with full compliance
   */
  async saveItemToVSDC(productData) {
    try {
      console.log(`📝 Saving item to VSDC: ${productData.name}`)

      // Validate required fields
      const validation = this.validateItemData(productData)
      if (!validation.isValid) {
        throw new Error(`Item validation failed: ${validation.errors.join(', ')}`)
      }

      // Codes not set explicitly on the product resolve against the synced
      // ZraCode table (VSDC /code/selectCodes), not a hardcoded guess —
      // this throws if codes have never been synced, rather than silently
      // submitting a value ZRA was never confirmed to accept.
      const [defaultTaxTyCd, defaultUnitCd] = await Promise.all([
        productData.taxType ? null : zraCodesService.getDefaultTaxTypeCode(),
        (productData.zraPackageUnit && productData.zraQuantityUnit) ? null : zraCodesService.getDefaultUnitCode(),
      ])

      // The current business's own tax number and branch, never the server's.
      await vsdcService.prime()

      // Build VSDC compliant item payload
      const vsdcPayload = {
        tpin: vsdcService.tpin,
        bhfId: vsdcService.bhfId || '000',
        itemCd: productData.sku || productData.id,
        itemClsCd: getProductClassification(productData) || productData.zraItemClassification,
        itemTyCd: '2', // 1=Raw Material, 2=Finished Product, 3=Service
        itemNm: productData.name,
        itemStdNm: productData.name, // Standard name (same as name)
        orgnNatCd: 'ZM', // Origin country (Zambia)
        pkgUnitCd: productData.zraPackageUnit || defaultUnitCd,
        qtyUnitCd: productData.zraQuantityUnit || defaultUnitCd,
        taxTyCd: productData.taxType || defaultTaxTyCd,
        btchNo: productData.batchNumber || null,
        bcd: productData.barcode || null,
        dftPrc: parseFloat(productData.price),
        grpPrcL1: parseFloat(productData.price), // Group price level 1
        grpPrcL2: parseFloat(productData.price), // Group price level 2
        grpPrcL3: parseFloat(productData.price), // Group price level 3
        grpPrcL4: parseFloat(productData.price), // Group price level 4
        grpPrcL5: parseFloat(productData.price), // Group price level 5
        addInfo: productData.description || '',
        sftyQty: productData.minStock || 0,
        isrcAplcbYn: 'N', // Insurance applicable (Y/N)
        useYn: productData.isActive ? 'Y' : 'N',
        regrNm: 'SYSTEM', // Registrant name
        regrId: 'SYSTEM', // Registrant ID
        modrNm: 'SYSTEM', // Modifier name
        modrId: 'SYSTEM'  // Modifier ID
      }
      
      // Submit to VSDC with retry mechanism
      const result = await this.submitWithRetry(vsdcPayload)
      
      if (result.success) {
        await markRegistrationSuccess(productData.id, result.data)
        
        console.log(`✅ Item saved to VSDC successfully: ${productData.name}`)
        return {
          success: true,
          itemCode: vsdcPayload.itemCd,
          zraResponse: result.data,
          message: 'Item saved to VSDC successfully'
        }
      } else {
        throw new Error(result.error)
      }
    } catch (error) {
      console.error('❌ Failed to save item to VSDC:', error.message)
      if (productData.id) {
        await markRegistrationFailed(productData.id, error.message)
      }
      return {
        success: false,
        error: error.message,
        code: 'ITEM_SAVE_FAILED'
      }
    }
  }

  /**
   * Submit item to VSDC with retry mechanism
   */
  async submitWithRetry(payload, attempt = 1) {
    try {
      // Ensure we have a valid VSDC connection
      if (!vsdcService.isInitialized) {
        await vsdcService.initialize()
      }
      
      const response = await vsdcService.makeAuthenticatedRequest(
        'POST',
        endpointAdapter.path('itemSave'),
        payload
      )
      
      if (response.success && response.data.resultCd === '000') {
        return {
          success: true,
          data: response.data
        }
      } else {
        throw new Error(response.data?.resultMsg || 'Unknown VSDC error')
      }
    } catch (error) {
      console.error(`❌ VSDC item submission attempt ${attempt} failed:`, error.message)
      
      if (attempt < this.maxRetries) {
        console.log(`🔄 Retrying item submission in ${this.retryDelay}ms...`)
        await new Promise(resolve => setTimeout(resolve, this.retryDelay))
        return this.submitWithRetry(payload, attempt + 1)
      }
      
      return {
        success: false,
        error: error.message,
        attempts: attempt
      }
    }
  }

  /**
   * Get ZRA item classification codes
   */
  async getItemClassificationCodes() {
    try {
      await vsdcService.prime()
      const response = await vsdcService.makeAuthenticatedRequest(
        'POST',
        vsdcService.endpoints.codesGet,
        {
          tpin: vsdcService.tpin,
          bhfId: vsdcService.bhfId || '000',
          cdCls: '04' // Item classification codes
        }
      )
      
      if (response.success && response.data.resultCd === '000') {
        return {
          success: true,
          codes: response.data.clsList || [],
          message: 'Classification codes retrieved successfully'
        }
      } else {
        throw new Error(response.data?.resultMsg || 'Failed to get classification codes')
      }
    } catch (error) {
      console.error('❌ Failed to get classification codes:', error.message)
      return {
        success: false,
        error: error.message,
        code: 'CLASSIFICATION_CODES_FAILED'
      }
    }
  }

  /**
   * Validate item data against VSDC requirements
   */
  validateItemData(productData) {
    const errors = []
    const warnings = []
    
    // Required fields validation
    if (!productData.name) errors.push('Product name is required')
    if (!productData.price || productData.price <= 0) {
      errors.push('Valid product price is required')
    }
    
    // ZRA specific validations
    const classification =
      getProductClassification(productData) || productData.zraItemClassification;
    if (!classification) {
      errors.push('ZRA item classification code is required')
    }
    if (!productData.sku && !productData.id) {
      errors.push('SKU is required for VSDC item registration')
    }
    if (!productData.taxType && !productData.vatCategoryCode) {
      warnings.push('Tax type should be specified for accurate tax calculation')
    }
    if (!productData.zraPackageUnit && !productData.unit) {
      errors.push('Package unit is required for ZRA reporting')
    }
    if (!productData.zraQuantityUnit && !productData.unit) {
      errors.push('Quantity unit is required for ZRA reporting')
    }
    
    // Barcode validation
    if (productData.barcode && !this.isValidBarcode(productData.barcode)) {
      warnings.push('Barcode format may not be ZRA compliant')
    }
    
    return {
      isValid: errors.length === 0,
      errors,
      warnings
    }
  }

  /**
   * Validate barcode format
   */
  isValidBarcode(barcode) {
    // Basic barcode validation - you can enhance this based on ZRA requirements
    return /^[0-9]{8,13}$/.test(barcode) // UPC/EAN format
  }

  /**
   * @deprecated Use productRegistration.markRegistrationSuccess instead
   */
  async updateLocalProduct(productId, zraResponse) {
    await markRegistrationSuccess(productId, zraResponse)
  }

  /**
   * Bulk save multiple items to VSDC
   */
  async bulkSaveItems(products) {
    const results = {
      successful: [],
      failed: [],
      totalCount: products.length
    }
    
    console.log(`📦 Bulk saving ${products.length} items to VSDC...`)
    
    for (const product of products) {
      try {
        const result = await this.saveItemToVSDC(product)
        
        if (result.success) {
          results.successful.push({
            productId: product.id,
            itemCode: result.itemCode
          })
        } else {
          results.failed.push({
            productId: product.id,
            error: result.error
          })
        }
        
        // Small delay between submissions to avoid overwhelming VSDC
        await new Promise(resolve => setTimeout(resolve, 200))
      } catch (error) {
        results.failed.push({
          productId: product.id,
          error: error.message
        })
      }
    }
    
    console.log(`✅ Bulk save completed: ${results.successful.length} successful, ${results.failed.length} failed`)
    
    return results
  }
}

module.exports = new ItemManagementService()
