import { PrismaClient } from '@prisma/client';
import { generateOrderId } from '../utils/helpers';
import { stableLegacyPaymentId } from '../utils/legacyPaymentResponse';
import { AppError } from '../utils/response';

const prisma = new PrismaClient();

export class PaymentService {
  private assertPositiveAmount(amount: number, description: string) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError(`${description} must be greater than zero`, 400, 400);
    }
  }

  private assertPositiveQuantity(count: number) {
    if (!Number.isSafeInteger(count) || count <= 0) {
      throw new AppError('Count must be a positive integer', 400, 400);
    }
  }

  async getPackages() {
    return await prisma.package.findMany();
  }

  async getVIPPackages() {
    return await prisma.vIPPackage.findMany();
  }

  async getBalance(userId: string) {
    const balance = await prisma.userBalance.findUnique({
      where: { user_id: userId }
    });

    if (!balance) {
      return {
        balance: 0,
        coupon_balance: 0,
        currency: 'USD'
      };
    }

    return {
      balance: balance.balance,
      coupon_balance: balance.coupon_balance,
      currency: balance.currency
    };
  }

  async consumeItem(userId: string, propsId: string, count: number, currency: string) {
    this.assertPositiveQuantity(count);

    return await prisma.$transaction(async (tx) => {
      const debit = await tx.userBalance.updateMany({
        where: { user_id: userId, balance: { gte: count } },
        data: { balance: { decrement: count } }
      });

      if (debit.count !== 1) {
        const balance = await tx.userBalance.findUnique({ where: { user_id: userId } });
        if (!balance) {
          throw new AppError('Balance not found', 404, 404);
        }
        throw new AppError('Insufficient balance', 400, 411);
      }

      const balance = await tx.userBalance.findUnique({ where: { user_id: userId } });
      if (!balance) {
        throw new AppError('Balance not found', 404, 404);
      }

      return {
        success: true,
        remaining_balance: balance.balance
      };
    });
  }

  async consumeCoupon(userId: string, propsId: string, count: number, currency: string) {
    this.assertPositiveQuantity(count);

    return await prisma.$transaction(async (tx) => {
      const debit = await tx.userBalance.updateMany({
        where: { user_id: userId, coupon_balance: { gte: count } },
        data: { coupon_balance: { decrement: count } }
      });

      if (debit.count !== 1) {
        const balance = await tx.userBalance.findUnique({ where: { user_id: userId } });
        if (!balance) {
          throw new AppError('Balance not found', 404, 404);
        }
        throw new AppError('Insufficient coupon balance', 400, 402);
      }

      const balance = await tx.userBalance.findUnique({ where: { user_id: userId } });
      if (!balance) {
        throw new AppError('Balance not found', 404, 404);
      }

      return {
        success: true,
        remaining_balance: balance.coupon_balance
      };
    });
  }

  async generateOrder(userId: string, data: {
    type: string;
    legacy_props_id: number;
    props_count?: number;
    currency: string;
  }) {
    if (data.props_count !== undefined) {
      this.assertPositiveQuantity(data.props_count);
    }

    if (!Number.isSafeInteger(data.legacy_props_id) || data.legacy_props_id <= 0) {
      throw new AppError('A valid package ID is required', 400, 400);
    }

    const matchingPackages = (await prisma.package.findMany()).filter((item) => (
      stableLegacyPaymentId(String(item.props_id || item.id || item.name || 'package')) === data.legacy_props_id
    ));

    if (matchingPackages.length === 0) {
      throw new AppError('Package not found', 404, 404);
    }

    if (matchingPackages.length > 1) {
      throw new AppError('Package ID is ambiguous', 409, 409);
    }

    const packageItem = matchingPackages[0];
    this.assertPositiveAmount(packageItem.price, 'Package price');

    const orderId = generateOrderId();

    return await prisma.order.create({
      data: {
        order_id: orderId,
        user_id: userId,
        type: data.type,
        price: packageItem.price,
        props_id: packageItem.props_id || undefined,
        count: data.props_count,
        package_id: packageItem.id,
        currency: data.currency,
        status: 'pending'
      }
    });
  }

  async queryOrder(orderId: string, userId: string) {
    return await prisma.order.findFirst({
      where: { order_id: orderId, user_id: userId }
    });
  }

  async updateOrderStatus(orderId: string, status: 'pending' | 'completed' | 'failed' | 'refunded') {
    return await prisma.order.update({
      where: { order_id: orderId },
      data: { status }
    });
  }

  async getOrderHistory(userId: string, filters: {
    type?: string;
    is_finish?: boolean;
    query_type?: string;
    offset?: number;
    size?: number;
  }) {
    const where: any = { user_id: userId };

    if (filters.type) {
      where.type = filters.type;
    }

    if (filters.is_finish !== undefined) {
      where.status = filters.is_finish ? 'completed' : { in: ['pending', 'failed'] };
    }

    return await prisma.order.findMany({
      where,
      orderBy: {
        created_at: 'desc'
      },
      skip: filters.offset || 0,
      take: filters.size || 20
    });
  }

  async processPayment(userId: string, orderId: string, paymentMethod: string) {
    const order = await prisma.order.findUnique({
      where: { order_id: orderId }
    });

    if (!order) {
      throw new AppError('Order not found', 404, 404);
    }

    if (order.user_id !== userId) {
      throw new AppError('Order does not belong to user', 403, 403);
    }

    if (order.status !== 'pending') {
      throw new AppError('Order already processed', 400, 400);
    }

    this.assertPositiveAmount(order.price, 'Order price');

    const result = await prisma.$transaction(async (tx) => {
      const claimedOrder = await tx.order.updateMany({
        where: { order_id: orderId, user_id: userId, status: 'pending' },
        data: { status: 'completed' }
      });

      if (claimedOrder.count !== 1) {
        throw new AppError('Order already processed', 400, 400);
      }

      const debit = await tx.userBalance.updateMany({
        where: { user_id: userId, balance: { gte: order.price } },
        data: { balance: { decrement: order.price } }
      });

      if (debit.count !== 1) {
        await tx.order.update({ where: { order_id: orderId }, data: { status: 'failed' } });
        return { success: false as const };
      }

      const balance = await tx.userBalance.findUnique({ where: { user_id: userId } });
      if (!balance) {
        throw new AppError('Balance not found', 404, 404);
      }

      return { success: true as const, remainingBalance: balance.balance };
    });

    if (!result.success) {
      throw new AppError('Insufficient balance', 400, 400);
    }

    return {
      success: true,
      orderId,
      remaining_balance: result.remainingBalance
    };
  }

  async purchaseVIPPackage(userId: string, packageId: string) {
    const vipPackage = await prisma.vIPPackage.findUnique({
      where: { id: packageId }
    });

    if (!vipPackage) {
      throw new AppError('VIP package not found', 404, 404);
    }

    this.assertPositiveAmount(vipPackage.price, 'VIP package price');

    const expireDate = await prisma.$transaction(async (tx) => {
      const debit = await tx.userBalance.updateMany({
        where: { user_id: userId, balance: { gte: vipPackage.price } },
        data: { balance: { decrement: vipPackage.price } }
      });

      if (debit.count !== 1) {
        throw new AppError('Insufficient balance', 400, 400);
      }

      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new AppError('User not found', 404, 404);
      }

      const expiration = user.vip_expire_date && user.vip_expire_date > new Date()
        ? new Date(user.vip_expire_date)
        : new Date();
      expiration.setDate(expiration.getDate() + vipPackage.duration);

      await tx.user.update({
        where: { id: userId },
        data: {
          vip_level: 1,
          vip_expire_date: expiration
        }
      });

      return expiration;
    });

    return {
      success: true,
      vip_level: 1,
      expire_date: expireDate
    };
  }
}
