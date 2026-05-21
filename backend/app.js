const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');

const app = express();
const port = 3000;

const ACCESS_SECRET = 'access_secret';
const REFRESH_SECRET = 'refresh_secret';
const ACCESS_EXPIRES_IN = '15m';
const REFRESH_EXPIRES_IN = '7d';
const ROLES = ['user', 'seller', 'admin'];

app.use(cors({
    origin: 'http://localhost:3001',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-refresh-token'],
}));
app.use(express.json());

const swaggerOptions = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'Internet Shop API - Контрольная работа №2',
            version: '2.0.0',
            description: 'API интернет-магазина техники: JWT, refresh-токены, RBAC, товары и пользователи',
        },
        servers: [{ url: `http://localhost:${port}` }],
        components: {
            securitySchemes: {
                bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
            }
        }
    },
    apis: ['./app.js'],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

let users = [
    {
        id: 1,
        email: 'admin@mail.ru',
        first_name: 'Главный',
        last_name: 'Администратор',
        passwordHash: bcrypt.hashSync('123456', 10),
        role: 'admin',
        blocked: false,
    },
    {
        id: 2,
        email: 'seller@mail.ru',
        first_name: 'Иван',
        last_name: 'Продавец',
        passwordHash: bcrypt.hashSync('123456', 10),
        role: 'seller',
        blocked: false,
    },
    {
        id: 3,
        email: 'user@mail.ru',
        first_name: 'Петр',
        last_name: 'Пользователь',
        passwordHash: bcrypt.hashSync('123456', 10),
        role: 'user',
        blocked: false,
    }
];

let refreshTokens = new Set();

let products = [
    {
        id: 1,
        title: 'Игровая мышь X7',
        category: 'Периферия',
        description: 'Удобная игровая мышь',
        price: 1500,
    },
    {
        id: 2,
        title: 'Механическая клавиатура K500',
        category: 'Периферия',
        description: 'Клавиатура с подсветкой',
        price: 3200,
    }
];

function publicUser(user) {
    return {
        id: user.id,
        email: user.email,
        first_name: user.first_name,
        last_name: user.last_name,
        role: user.role,
        blocked: user.blocked,
    };
}

function generateAccessToken(user) {
    return jwt.sign(
        {
            sub: String(user.id),
            email: user.email,
            role: user.role,
        },
        ACCESS_SECRET,
        { expiresIn: ACCESS_EXPIRES_IN }
    );
}

function generateRefreshToken(user) {
    return jwt.sign(
        {
            sub: String(user.id),
            email: user.email,
            role: user.role,
        },
        REFRESH_SECRET,
        { expiresIn: REFRESH_EXPIRES_IN }
    );
}

function authMiddleware(req, res, next) {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');

    if (scheme !== 'Bearer' || !token) {
        return res.status(401).json({ error: 'Missing or invalid Authorization header' });
    }

    try {
        const payload = jwt.verify(token, ACCESS_SECRET);
        const user = users.find(u => String(u.id) === String(payload.sub));

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (user.blocked) {
            return res.status(403).json({ error: 'User is blocked' });
        }

        req.user = payload;
        next();
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }
}

function roleMiddleware(allowedRoles) {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        next();
    };
}

function getRefreshTokenFromRequest(req) {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');

    return req.headers['x-refresh-token']
        || (scheme === 'Bearer' ? token : null)
        || req.body.refreshToken;
}

app.get('/', (req, res) => {
    res.send('API интернет-магазина. Swagger: /api-docs');
});

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Регистрация пользователя
 *     tags: [Auth]
 */
app.post('/api/auth/register', async (req, res) => {
    const { email, first_name, last_name, password, role } = req.body;

    if (!email || !first_name || !last_name || !password) {
        return res.status(400).json({ error: 'email, first_name, last_name and password are required' });
    }

    const exists = users.some(u => u.email === email);
    if (exists) {
        return res.status(409).json({ error: 'email already exists' });
    }

    const selectedRole = ROLES.includes(role) ? role : 'user';

    const user = {
        id: Date.now(),
        email,
        first_name,
        last_name,
        passwordHash: await bcrypt.hash(password, 10),
        role: selectedRole,
        blocked: false,
    };

    users.push(user);
    res.status(201).json(publicUser(user));
});

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Вход в систему
 *     tags: [Auth]
 */
app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ error: 'email and password are required' });
    }

    const user = users.find(u => u.email === email);
    if (!user || user.blocked) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    refreshTokens.add(refreshToken);

    res.json({ accessToken, refreshToken });
});

/**
 * @swagger
 * /api/auth/refresh:
 *   post:
 *     summary: Обновление пары токенов
 *     tags: [Auth]
 */
app.post('/api/auth/refresh', (req, res) => {
    const refreshToken = getRefreshTokenFromRequest(req);

    if (!refreshToken) {
        return res.status(400).json({ error: 'refreshToken is required' });
    }

    if (!refreshTokens.has(refreshToken)) {
        return res.status(401).json({ error: 'Invalid refresh token' });
    }

    try {
        const payload = jwt.verify(refreshToken, REFRESH_SECRET);
        const user = users.find(u => String(u.id) === String(payload.sub));

        if (!user || user.blocked) {
            return res.status(401).json({ error: 'User not found or blocked' });
        }

        refreshTokens.delete(refreshToken);

        const newAccessToken = generateAccessToken(user);
        const newRefreshToken = generateRefreshToken(user);
        refreshTokens.add(newRefreshToken);

        res.json({
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
        });
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
});

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Получение текущего пользователя
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 */
app.get('/api/auth/me', authMiddleware, (req, res) => {
    const user = users.find(u => String(u.id) === String(req.user.sub));
    res.json(publicUser(user));
});

/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Получить список пользователей
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 */
app.get('/api/users', authMiddleware, roleMiddleware(['admin']), (req, res) => {
    res.json(users.map(publicUser));
});

app.get('/api/users/:id', authMiddleware, roleMiddleware(['admin']), (req, res) => {
    const user = users.find(u => u.id == req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(publicUser(user));
});

app.put('/api/users/:id', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    const user = users.find(u => u.id == req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { email, first_name, last_name, role, password, blocked } = req.body;

    if (email !== undefined) user.email = email;
    if (first_name !== undefined) user.first_name = first_name;
    if (last_name !== undefined) user.last_name = last_name;
    if (ROLES.includes(role)) user.role = role;
    if (blocked !== undefined) user.blocked = Boolean(blocked);
    if (password) user.passwordHash = await bcrypt.hash(password, 10);

    res.json(publicUser(user));
});

app.delete('/api/users/:id', authMiddleware, roleMiddleware(['admin']), (req, res) => {
    const user = users.find(u => u.id == req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    user.blocked = true;
    res.json({ message: 'User blocked', user: publicUser(user) });
});

/**
 * @swagger
 * /api/products:
 *   get:
 *     summary: Получить список товаров
 *     tags: [Products]
 */
app.get('/api/products', authMiddleware, roleMiddleware(['user', 'seller', 'admin']), (req, res) => {
    res.json(products);
});

app.get('/api/products/:id', authMiddleware, roleMiddleware(['user', 'seller', 'admin']), (req, res) => {
    const product = products.find(p => p.id == req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
});

app.post('/api/products', authMiddleware, roleMiddleware(['seller', 'admin']), (req, res) => {
    const { title, name, category, description, price } = req.body;

    if (!(title || name) || !category || !description || price === undefined) {
        return res.status(400).json({ error: 'title, category, description and price are required' });
    }

    const product = {
        id: Date.now(),
        title: title || name,
        category,
        description,
        price: Number(price),
    };

    products.push(product);
    res.status(201).json(product);
});

app.put('/api/products/:id', authMiddleware, roleMiddleware(['seller', 'admin']), (req, res) => {
    const product = products.find(p => p.id == req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const { title, name, category, description, price } = req.body;

    if (title !== undefined || name !== undefined) product.title = title || name;
    if (category !== undefined) product.category = category;
    if (description !== undefined) product.description = description;
    if (price !== undefined) product.price = Number(price);

    res.json(product);
});

app.delete('/api/products/:id', authMiddleware, roleMiddleware(['admin']), (req, res) => {
    const exists = products.some(p => p.id == req.params.id);
    if (!exists) return res.status(404).json({ error: 'Product not found' });

    products = products.filter(p => p.id != req.params.id);
    res.json({ message: 'Product deleted' });
});

// Совместимость со старым фронтендом: редирект на новые /api-маршруты
app.get('/products', (req, res) => res.redirect('/api/products'));

app.listen(port, () => {
    console.log(`Сервер запущен на http://localhost:${port}`);
    console.log(`Swagger UI: http://localhost:${port}/api-docs`);
});
