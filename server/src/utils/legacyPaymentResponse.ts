export const stableLegacyPaymentId = (value: string): number => {
  const numeric = value.match(/\d+/g)?.join('');

  if (numeric) {
    const parsed = Number(numeric.slice(0, 9));
    if (parsed > 0) return parsed;
  }

  let hash = 2166136261;

  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return ((hash >>> 0) % 999999999) + 1;
};

const asNumber = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asInt = (value: unknown, fallback = 0): number => Math.round(asNumber(value, fallback));

const orderStatus = (status: string): number => {
  switch (status) {
    case 'completed':
      return 1;
    case 'failed':
      return 2;
    case 'refunded':
      return 3;
    case 'pending':
    default:
      return 0;
  }
};

export const toLegacyPackage = (item: any) => ({
  id: stableLegacyPaymentId(String(item.props_id || item.id || item.name || 'package')),
  category: 1,
  name: item.name || '',
  description: item.description || '',
  discount: 1,
  expireTime: 0,
  feeType: 1,
  googleId: item.google_id || '',
  googleName: item.google_name || item.name || '',
  googlePrice: String(item.google_price ?? item.price ?? ''),
  googleStatus: item.google_status || '',
  hebiPrice: asInt(asNumber(item.price) * 100),
  icon: item.icon || '',
  recommend: asInt(item.recommend),
  vipType: 0
});

export const toLegacyVipPackage = (item: any) => ({
  id: stableLegacyPaymentId(String(item.id || item.name || 'vip-package')),
  category: 2,
  name: item.name || '',
  description: item.benefits || '',
  discount: 1,
  expireTime: asInt(item.duration) * 24 * 60 * 60 * 1000,
  feeType: 1,
  googleId: item.google_id || '',
  googleName: item.google_name || item.name || '',
  googlePrice: String(item.google_price ?? item.price ?? ''),
  googleStatus: item.google_status || '',
  guidePrice: asInt(item.guide_price ?? item.price),
  hebiPrice: asInt(item.hebi_price ?? item.price),
  icon: item.icon || '',
  recommend: asInt(item.recommend),
  vipLevel: asInt(item.vip_level, 1),
  vipType: 1
});

export const toLegacyOrder = (order: any) => ({
  channelName: order.currency || '',
  hebiPrice: asInt(asNumber(order.price) * 100),
  orderId: order.order_id,
  orderTime: order.created_at instanceof Date
    ? order.created_at.toISOString()
    : new Date(order.created_at).toISOString(),
  product: order.props_id || order.package_id || order.type || '',
  status: orderStatus(order.status),
  rawStatus: order.status
});

export const toLegacyWalletRecord = (order: any) => ({
  amount: asNumber(order.price),
  businessId: stableLegacyPaymentId(String(order.type || order.order_id || 'order')),
  businessOrderId: order.order_id,
  channelId: order.currency || '',
  channelName: order.currency || '',
  currency: 0,
  mark: order.status || '',
  orderTime: order.created_at instanceof Date
    ? order.created_at.getTime()
    : new Date(order.created_at).getTime(),
  productName: order.props_id || order.package_id || order.type || '',
  status: orderStatus(order.status),
  statusDesc: order.status || '',
  uid: order.user_id
});

export const toLegacyOrderHistory = (orders: any[]) => ({
  list: orders.map(toLegacyWalletRecord),
  total: orders.length
});
