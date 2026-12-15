import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export class ShopService {
  async getScopeList() {
    return [
      {
        scope: '0',
        name: 'All'
      },
      {
        scope: '1',
        name: 'Items'
      },
      {
        scope: '2',
        name: 'VIP'
      }
    ];
  }

  async getChestList() {
    return [
      {
        id: 1001,
        category: 1,
        name: 'Basic Chest',
        icon: '',
        description: 'Contains common items',
        feeType: 1,
        bonusType: 0,
        expireTime: 0,
        hebiPrice: 100,
        realHebiPrice: 100,
        guidePrice: 100,
        discount: 1,
        recommend: 1,
        vipType: 0,
        vipLevel: 0,
        googleId: '',
        googleName: '',
        googleStatus: '',
        googlePrice: '',
        scope: '0',
        cd: 0,
        isRepeat: 1,
        isUseingCoupon: 0,
        coupon: 0,
        scopeList: []
      },
      {
        id: 1002,
        category: 1,
        name: 'Rare Chest',
        icon: '',
        description: 'Contains rare items',
        feeType: 1,
        bonusType: 0,
        expireTime: 0,
        hebiPrice: 500,
        realHebiPrice: 500,
        guidePrice: 500,
        discount: 1,
        recommend: 0,
        vipType: 0,
        vipLevel: 0,
        googleId: '',
        googleName: '',
        googleStatus: '',
        googlePrice: '',
        scope: '0',
        cd: 0,
        isRepeat: 1,
        isUseingCoupon: 0,
        coupon: 0,
        scopeList: []
      }
    ];
  }

  async getShopItems(category?: string) {
    return this.getChestList();
  }

  async getItem(itemId: string) {
    const staticItem = (await this.getChestList()).find(
      (item) => String(item.id) === String(itemId)
    );

    if (staticItem) {
      return staticItem;
    }

    return await prisma.package.findUnique({
      where: { id: itemId }
    });
  }
}
