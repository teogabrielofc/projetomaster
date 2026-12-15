import express from 'express';
import * as shopController from '../controllers/shopController';

const router = express.Router();

router.get('/mc/oversea/api/v1/mutiplayerMarket/scopeList', shopController.getScopeList);
router.get('/mc/oversea/api/v1/mutiplayerMarket/chestList', shopController.getChestList);
router.get('/mc/oversea/api/v1/mutiplayerMarket/items', shopController.getShopItems);
router.get('/mc/oversea/api/v1/mutiplayerMarket/item/:itemId', shopController.getItem);

export default router;
