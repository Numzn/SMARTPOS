/** What a person at the till should read for each failure. */
export function pinErrorMessage(result) {
  switch (result.code) {
    case 'INVALID_PIN':
      return 'That PIN is not right.';
    case 'PIN_LOCKED':
      return 'Too many wrong tries. Wait a few minutes, or ask your manager to reset your PIN.';
    case 'NETWORK':
      return result.error;
    default:
      return result.error || 'Sign-in failed. Try again.';
  }
}
