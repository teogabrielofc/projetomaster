import { PrismaClient } from '@prisma/client';
import { AppError } from '../utils/response';

const prisma = new PrismaClient();

export class BalanceService {
  async getOrCreateBalance(userId: string) {
    let balance = await prisma.userBalance.findUnique({
      where: { user_id: userId }
    });

    if (!balance) {
      balance = await prisma.userBalance.create({
        data: {
          user_id: userId,
          balance: 0,
          coupon_balance: 0,
          currency: 'USD'
        }
      });
    }

    return balance;
  }

  async getBalance(userId: string) {
    return await prisma.userBalance.findUnique({
      where: { user_id: userId }
    });
  }

  async updateBalance(userId: string, amount: number, isCoupon: boolean = false) {
    const balance = await this.getOrCreateBalance(userId);

    if (isCoupon) {
      return await prisma.userBalance.update({
        where: { user_id: userId },
        data: { coupon_balance: balance.coupon_balance + amount }
      });
    } else {
      return await prisma.userBalance.update({
        where: { user_id: userId },
        data: { balance: balance.balance + amount }
      });
    }
  }

  async canAfford(userId: string, amount: number, useCoupon: boolean = false): Promise<boolean> {
    const balance = await this.getBalance(userId);

    if (!balance) return false;

    if (useCoupon) {
      return balance.coupon_balance >= amount;
    } else {
      return balance.balance >= amount;
    }
  }

  async deductBalance(userId: string, amount: number, useCoupon: boolean = false) {
    const balance = await this.getBalance(userId);

    if (!balance) {
      throw new AppError('Balance not found', 404, 404);
    }

    if (useCoupon) {
      if (balance.coupon_balance < amount) {
        throw new AppError('Insufficient coupon balance', 400, 400);
      }

      return await prisma.userBalance.update({
        where: { user_id: userId },
        data: { coupon_balance: balance.coupon_balance - amount }
      });
    } else {
      if (balance.balance < amount) {
        throw new AppError('Insufficient balance', 400, 400);
      }

      return await prisma.userBalance.update({
        where: { user_id: userId },
        data: { balance: balance.balance - amount }
      });
    }
  }

  async addBonusBalance(userId: string, amount: number) {
    return await this.updateBalance(userId, amount, false);
  }
}
