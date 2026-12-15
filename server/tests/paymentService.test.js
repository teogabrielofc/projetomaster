const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function clone(value) {
  return value === undefined || value === null ? value : structuredClone(value);
}

function createFakePrisma({ balances = {}, coupons = {}, orders = [], packages = [], vipPackages = [], users = [] } = {}) {
  const state = {
    balances: new Map(Object.entries(balances).map(([userId, balance]) => [userId, { user_id: userId, balance, coupon_balance: coupons[userId] || 0, currency: 'USD' }])),
    orders: new Map(orders.map((order) => [order.order_id, clone(order)])),
    packages: packages.map(clone),
    vipPackages: new Map(vipPackages.map((entry) => [entry.id, clone(entry)])),
    users: new Map(users.map((user) => [user.id, clone(user)]))
  };
  let transactionQueue = Promise.resolve();

  const db = {
    state,
    userBalance: {
      findUnique: async ({ where }) => clone(state.balances.get(where.user_id) || null),
      update: async ({ where, data }) => {
        const record = state.balances.get(where.user_id);
        if (!record) throw new Error('balance missing');
        for (const field of ['balance', 'coupon_balance']) {
          if (data[field] !== undefined) {
            record[field] = typeof data[field] === 'object'
              ? record[field] + (data[field].decrement ? -data[field].decrement : data[field].increment)
              : data[field];
          }
        }
        return clone(record);
      },
      updateMany: async ({ where, data }) => {
        const record = state.balances.get(where.user_id);
        if (!record) return { count: 0 };
        const field = where.balance !== undefined ? 'balance' : 'coupon_balance';
        const minimum = where[field]?.gte;
        if (minimum !== undefined && record[field] < minimum) return { count: 0 };
        const change = data[field];
        record[field] = typeof change === 'object'
          ? record[field] + (change.decrement ? -change.decrement : change.increment)
          : change;
        return { count: 1 };
      }
    },
    order: {
      findUnique: async ({ where }) => clone(state.orders.get(where.order_id) || null),
      findFirst: async ({ where }) => {
        const order = state.orders.get(where.order_id);
        return order && (!where.user_id || order.user_id === where.user_id) && (!where.status || order.status === where.status)
          ? clone(order)
          : null;
      },
      update: async ({ where, data }) => {
        const order = state.orders.get(where.order_id);
        if (!order) throw new Error('order missing');
        Object.assign(order, data);
        return clone(order);
      },
      updateMany: async ({ where, data }) => {
        const order = state.orders.get(where.order_id);
        if (!order || (where.user_id && order.user_id !== where.user_id) || (where.status && order.status !== where.status)) {
          return { count: 0 };
        }
        Object.assign(order, data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        const order = { id: `created-${state.orders.size + 1}`, ...clone(data), created_at: new Date() };
        state.orders.set(order.order_id, order);
        return clone(order);
      }
    },
    package: {
      findMany: async () => clone(state.packages)
    },
    vIPPackage: {
      findUnique: async ({ where }) => clone(state.vipPackages.get(where.id) || null)
    },
    user: {
      findUnique: async ({ where }) => clone(state.users.get(where.id) || null),
      update: async ({ where, data }) => {
        const user = state.users.get(where.id);
        if (!user) throw new Error('user missing');
        Object.assign(user, data);
        return clone(user);
      }
    },
    userSession: {
      findFirst: async ({ where }) => {
        const mcboxKey = where.mcbox_key;
        if (mcboxKey === 'owner-key') return { user_id: 'user-owner', expires_at: new Date(Date.now() + 60_000) };
        if (mcboxKey === 'other-key') return { user_id: 'user-other', expires_at: new Date(Date.now() + 60_000) };
        return null;
      }
    },
    $transaction(operation) {
      if (Array.isArray(operation)) return Promise.all(operation);

      const run = transactionQueue.then(async () => {
        const snapshot = {
          balances: clone([...state.balances.entries()]),
          orders: clone([...state.orders.entries()]),
          users: clone([...state.users.entries()])
        };
        try {
          return await operation(db);
        } catch (error) {
          state.balances = new Map(snapshot.balances);
          state.orders = new Map(snapshot.orders);
          state.users = new Map(snapshot.users);
          throw error;
        }
      });
      transactionQueue = run.catch(() => undefined);
      return run;
    }
  };

  return db;
}

async function withFakePrisma(fakePrisma, callback, extraModulePaths = []) {
  const root = require.resolve('../dist/services/paymentService');
  const auth = require.resolve('../dist/middleware/auth');
  const controller = require.resolve('../dist/controllers/paymentController');
  const routes = require.resolve('../dist/routes/paymentRoutes');
  const modulePaths = [...new Set([root, auth, controller, routes, ...extraModulePaths])];
  const previousModules = new Map(modulePaths.map((path) => [path, require.cache[path]]));
  for (const path of modulePaths) delete require.cache[path];

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === '@prisma/client') {
      return { PrismaClient: class { constructor() { return fakePrisma; } } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return await callback({
      PaymentService: require(root).PaymentService,
      paymentController: require(controller),
      paymentRoutes: require(routes).default
    });
  } finally {
    Module._load = originalLoad;
    for (const path of modulePaths) {
      delete require.cache[path];
      if (previousModules.get(path)) require.cache[path] = previousModules.get(path);
    }
  }
}

function invokeController(handler, body, userId = 'user1') {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); }
    };
    handler({ body, user: { id: userId }, params: {}, query: {} }, response, reject);
  });
}

test('legacy item and coupon consumption responses match the APK DTOs', async () => {
  const db = createFakePrisma({ balances: { user1: 8 }, coupons: { user1: 3 } });
  await withFakePrisma(db, async ({ paymentController }) => {
    const item = await invokeController(paymentController.consumeItem, {
      propsId: 101,
      count: 2,
      currency: 'USD'
    });
    const coupon = await invokeController(paymentController.consumeCoupon, {
      propsId: 202,
      count: 1,
      currency: 'USD'
    });

    assert.equal(item.status, 200);
    assert.equal(item.body.code, 201);
    assert.equal(item.body.message, 'success');
    assert.equal(typeof item.body.data, 'string');
    assert.deepEqual(JSON.parse(item.body.data), { icon: '', success: true, remaining_balance: 6 });

    assert.equal(coupon.status, 200);
    assert.equal(coupon.body.code, 200);
    assert.equal(coupon.body.message, 'success');
    assert.equal(typeof coupon.body.data, 'string');
    assert.deepEqual(JSON.parse(coupon.body.data), { icon: '', success: true, remaining_balance: 2 });
    assert.equal(db.state.balances.get('user1').balance, 6);
    assert.equal(db.state.balances.get('user1').coupon_balance, 2);
  });
});

test('insufficient wallet and coupon responses use the APK legacy codes without debiting', async () => {
  const db = createFakePrisma({ balances: { user1: 1 }, coupons: { user1: 0 } });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    await assert.rejects(service.consumeItem('user1', 'item1', 2, 'USD'), (error) => error.code === 411);
    await assert.rejects(service.consumeCoupon('user1', 'coupon1', 1, 'USD'), (error) => error.code === 402);
    assert.equal(db.state.balances.get('user1').balance, 1);
    assert.equal(db.state.balances.get('user1').coupon_balance, 0);
  });
});

test('wallet consumption rejects zero, negative, fractional, and non-finite quantities', async () => {
  const db = createFakePrisma({ balances: { user1: 20 } });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(service.consumeItem('user1', 'item1', quantity, 'USD'), (error) => error.statusCode === 400);
      await assert.rejects(service.consumeCoupon('user1', 'coupon1', quantity, 'USD'), (error) => error.statusCode === 400);
    }
    assert.equal(db.state.balances.get('user1').balance, 20);
    assert.equal(db.state.balances.get('user1').coupon_balance, 0);
  });
});

test('order generation rejects invalid item quantities before creating an order', async () => {
  const db = createFakePrisma();
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(
        service.generateOrder('user1', { type: 'item', price: 3, props_count: quantity, currency: 'USD' }),
        (error) => error.statusCode === 400
      );
    }
    assert.equal(db.state.orders.size, 0);
  });
});

test('order generation uses the canonical catalog price and identifiers instead of client values', async () => {
  const db = createFakePrisma({
    packages: [{
      id: '11111111-1111-4111-8111-111111111000',
      name: 'Basic Coins Pack',
      price: 0.99,
      props_id: 'coins_1000',
      count: 1000,
      package_type: 'currency'
    }]
  });

  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const order = await service.generateOrder('user1', {
      type: '3',
      legacy_props_id: 1000,
      price: 0.01,
      props_id: '999999',
      props_count: 1,
      package_id: '0',
      currency: 'USD'
    });

    assert.equal(order.price, 0.99);
    assert.equal(order.props_id, 'coins_1000');
    assert.equal(order.package_id, '11111111-1111-4111-8111-111111111000');
    assert.equal(order.count, 1);
    assert.equal(db.state.orders.size, 1);
  });
});

test('order generation rejects a legacy product id absent from the catalog without creating an order', async () => {
  const db = createFakePrisma({
    packages: [{
      id: '11111111-1111-4111-8111-111111111000',
      name: 'Basic Coins Pack',
      price: 0.99,
      props_id: 'coins_1000',
      count: 1000,
      package_type: 'currency'
    }]
  });

  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    await assert.rejects(
      service.generateOrder('user1', {
        type: '3',
        legacy_props_id: 7777,
        price: 0.01,
        props_count: 1,
        currency: 'USD'
      }),
      (error) => error.statusCode === 404
    );
    assert.equal(db.state.orders.size, 0);
  });
});

test('order generation rejects malformed legacy product ids without creating an order', async () => {
  const db = createFakePrisma({ packages: [{ id: '11111111-1111-4111-8111-111111111000', name: 'Basic Coins Pack', price: 0.99, props_id: 'coins_1000' }] });

  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    for (const legacyPropsId of [0, -1, 1.5, Number.NaN]) {
      await assert.rejects(
        service.generateOrder('user1', {
          type: '3',
          legacy_props_id: legacyPropsId,
          props_count: 1,
          currency: 'USD'
        }),
        (error) => error.statusCode === 400
      );
    }
    assert.equal(db.state.orders.size, 0);
  });
});

test('order generation refuses a legacy product id that resolves to multiple catalog entries', async () => {
  const db = createFakePrisma({
    packages: [
      { id: 'package-a', name: 'Coins Pack A', price: 0.99, props_id: 'coins_1000' },
      { id: 'package-b', name: 'Coins Pack B', price: 1.99, props_id: 'coins_1000' }
    ]
  });

  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    await assert.rejects(
      service.generateOrder('user1', {
        type: '3',
        legacy_props_id: 1000,
        props_count: 1,
        currency: 'USD'
      }),
      (error) => error.statusCode === 409
    );
    assert.equal(db.state.orders.size, 0);
  });
});

test('legacy package catalog reports the dollar price in cents for the APK order flow', () => {
  const { toLegacyPackage } = require('../dist/utils/legacyPaymentResponse');
  const item = {
    id: 'catalog-package-1000',
    name: 'Basic Coins Pack',
    price: 0.99,
    props_id: 'coins_1000'
  };
  const result = toLegacyPackage(item);
  const resultWithUnmodeledHebiPrice = toLegacyPackage({ ...item, hebi_price: 0.99 });

  assert.equal(result.id, 1000);
  assert.equal(result.hebiPrice, 99);
  assert.equal(resultWithUnmodeledHebiPrice.hebiPrice, 99);
});

test('legacy order lookup reports the stored dollar price in cents', () => {
  const { toLegacyOrder } = require('../dist/utils/legacyPaymentResponse');
  const baseOrder = {
    currency: 'USD',
    order_id: 'order-cents',
    created_at: new Date('2026-10-16T00:00:00.000Z'),
    props_id: 'coins_1000',
    status: 'completed'
  };

  assert.equal(toLegacyOrder({ ...baseOrder, price: 0.99 }).hebiPrice, 99);
  assert.equal(toLegacyOrder({ ...baseOrder, price: 1.25 }).hebiPrice, 125);
});

test('legacy order endpoint accepts the APK form and prices the selected catalog product', async () => {
  const db = createFakePrisma({
    packages: [{
      id: '11111111-1111-4111-8111-111111111000',
      name: 'Basic Coins Pack',
      price: 0.99,
      props_id: 'coins_1000',
      count: 1000,
      package_type: 'currency'
    }],
    balances: { 'user-owner': 12 },
    users: [{ id: 'user-owner' }]
  });

  await withFakePrisma(db, async ({ paymentRoutes }) => {
    const express = require('express');
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(paymentRoutes);
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ error: error.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    try {
      const address = server.address();
      const response = await fetch(`http://127.0.0.1:${address.port}/mc/oversea/api/v1/pay/genOrderId`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          mcboxkey: 'owner-key'
        },
        body: new URLSearchParams({
          type: '3',
          price: '0.01',
          propsId: '1000',
          propsCount: '1',
          packageId: '0',
          currency: 'empty'
        })
      });

      assert.equal(response.status, 200);
      const payload = await response.json();
      const order = db.state.orders.get(payload.data);
      assert.ok(order);
      assert.equal(order.price, 0.99);
      assert.equal(order.props_id, 'coins_1000');
      assert.equal(order.package_id, '11111111-1111-4111-8111-111111111000');
      assert.equal(order.type, '3');
      assert.equal(order.status, 'pending');
      assert.equal(db.state.balances.get('user-owner').balance, 12);
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    }
  });
});

test('concurrent item consumption cannot spend the same wallet balance twice', async () => {
  const db = createFakePrisma({ balances: { user1: 10 } });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const results = await Promise.allSettled([
      service.consumeItem('user1', 'item1', 7, 'USD'),
      service.consumeItem('user1', 'item2', 7, 'USD')
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(db.state.balances.get('user1').balance, 3);
  });
});

test('concurrent coupon consumption cannot spend the same coupon balance twice', async () => {
  const db = createFakePrisma({ balances: { user1: 0 }, coupons: { user1: 10 } });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const results = await Promise.allSettled([
      service.consumeCoupon('user1', 'coupon1', 7, 'USD'),
      service.consumeCoupon('user1', 'coupon2', 7, 'USD')
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(db.state.balances.get('user1').coupon_balance, 3);
  });
});

test('concurrent order payments debit once and complete the order once', async () => {
  const db = createFakePrisma({
    balances: { user1: 10 },
    orders: [{ order_id: 'order1', user_id: 'user1', price: 7, status: 'pending' }]
  });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const results = await Promise.allSettled([
      service.processPayment('user1', 'order1', 'balance'),
      service.processPayment('user1', 'order1', 'balance')
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(db.state.balances.get('user1').balance, 3);
    assert.equal(db.state.orders.get('order1').status, 'completed');
  });
});

test('order payment rejects a non-positive or non-finite stored price without crediting the wallet', async () => {
  for (const price of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    const db = createFakePrisma({
      balances: { user1: 10 },
      orders: [{ order_id: 'order1', user_id: 'user1', price, status: 'pending' }]
    });
    await withFakePrisma(db, async ({ PaymentService }) => {
      const service = new PaymentService();
      await assert.rejects(service.processPayment('user1', 'order1', 'balance'), (error) => error.statusCode === 400);
      assert.equal(db.state.balances.get('user1').balance, 10);
      assert.equal(db.state.orders.get('order1').status, 'pending');
    });
  }
});

test('concurrent VIP purchases cannot overdraw the wallet', async () => {
  const db = createFakePrisma({
    balances: { user1: 10 },
    vipPackages: [{ id: 'vip1', price: 7, duration: 30 }],
    users: [{ id: 'user1', vip_level: 0, vip_expire_date: null }]
  });
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const results = await Promise.allSettled([
      service.purchaseVIPPackage('user1', 'vip1'),
      service.purchaseVIPPackage('user1', 'vip1')
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(db.state.balances.get('user1').balance, 3);
  });
});

test('concurrent successful VIP purchases extend the expiry once per purchase', async () => {
  const db = createFakePrisma({
    balances: { user1: 20 },
    vipPackages: [{ id: 'vip1', price: 7, duration: 30 }],
    users: [{ id: 'user1', vip_level: 0, vip_expire_date: null }]
  });
  const startedAt = Date.now();
  await withFakePrisma(db, async ({ PaymentService }) => {
    const service = new PaymentService();
    const results = await Promise.all([
      service.purchaseVIPPackage('user1', 'vip1'),
      service.purchaseVIPPackage('user1', 'vip1')
    ]);

    assert.equal(results.length, 2);
    assert.equal(db.state.balances.get('user1').balance, 6);
    assert.ok(db.state.users.get('user1').vip_expire_date.getTime() > startedAt + 55 * 24 * 60 * 60 * 1000);
  });
});

test('order lookup returns a legacy result code that matches each stored order state', async () => {
  const orderStates = [
    ['pending-order', 'pending', 406, 0],
    ['completed-order', 'completed', 200, 1],
    ['failed-order', 'failed', 500, 2],
    ['refunded-order', 'refunded', 500, 3],
    ['unknown-order', 'unexpected', 500, 0]
  ];
  const db = createFakePrisma({
    orders: orderStates.map(([order_id, status]) => ({
      order_id,
      user_id: 'user-owner',
      type: 'item',
      price: 2,
      status,
      count: 1,
      currency: 'USD',
      created_at: new Date()
    })),
    users: [{ id: 'user-owner' }]
  });

  await withFakePrisma(db, async ({ paymentRoutes }) => {
    const express = require('express');
    const app = express();
    app.use(paymentRoutes);
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ error: error.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    try {
      const address = server.address();
      for (const [orderId, status, expectedCode, expectedLegacyStatus] of orderStates) {
        const response = await fetch(`http://127.0.0.1:${address.port}/mc/oversea/api/v1/pay/queryOrder?orderId=${orderId}`, {
          headers: { mcboxkey: 'owner-key' }
        });
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.code, expectedCode, `unexpected legacy code for ${status}`);
        assert.equal(payload.data.status, expectedLegacyStatus);
        assert.equal(db.state.orders.get(orderId).status, status);
      }
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    }
  });
});

test('order lookup hides another user’s order and requires authentication', async () => {
  const db = createFakePrisma({
    orders: [{ order_id: 'order1', user_id: 'user-owner', type: 'item', price: 2, status: 'completed', count: 1, currency: 'USD', created_at: new Date() }],
    users: [{ id: 'user-owner' }, { id: 'user-other' }]
  });
  await withFakePrisma(db, async ({ paymentRoutes }) => {
    const express = require('express');
    const app = express();
    app.use(paymentRoutes);
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ error: error.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    try {
      const address = server.address();
      const endpoint = `http://127.0.0.1:${address.port}/mc/oversea/api/v1/pay/queryOrder?orderId=order1`;
      const anonymous = await fetch(endpoint);
      assert.equal(anonymous.status, 401);

      const owner = await fetch(endpoint, { headers: { mcboxkey: 'owner-key' } });
      assert.equal(owner.status, 200);

      const otherUser = await fetch(endpoint, { headers: { mcboxkey: 'other-key' } });
      assert.equal(otherUser.status, 404);
    } finally {
      if (server.listening) {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
    }
  });
});
