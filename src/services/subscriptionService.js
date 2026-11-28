export function getDefaultSubscriptionFields() {
  return {
    subscriptionActive: false,
    subscriptionExpiry: null,
    planId: null,
    lastPaymentId: null,
  };
}

export function hasActiveSubscription(userProfile) {
  if (!userProfile || userProfile.subscriptionActive !== true) {
    return false;
  }
  if (!userProfile.subscriptionExpiry) {
    return false;
  }

  const rawExpiry =
    typeof userProfile.subscriptionExpiry?.toDate === "function"
      ? userProfile.subscriptionExpiry.toDate()
      : userProfile.subscriptionExpiry;

  const expiryTime = new Date(rawExpiry).getTime();
  return !Number.isNaN(expiryTime) && expiryTime > Date.now();
}
