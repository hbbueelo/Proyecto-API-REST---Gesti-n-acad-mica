// Configura Express, autentica las peticiones y publica la API académica y la web estática.
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const { db, ready, run, get, hashPassword } = require('./database');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const TOKEN_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_LIFETIME_SECONDS = 8 * 60 * 60;

app.use(cors());
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.resolve(__dirname, 'public')));

// Ejecuta consultas de lectura y mantiene la respuesta JSON consistente.
const all = (sql, params = []) => new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});
const comparePassword = (password, storedHash) => new Promise((resolve, reject) => {
    const [salt, expectedHex] = String(storedHash || '').split(':');
    if (!salt || !expectedHex) return resolve(false);
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
        if (error) return reject(error);
        const expected = Buffer.from(expectedHex, 'hex');
        resolve(expected.length === derivedKey.length && crypto.timingSafeEqual(expected, derivedKey));
    });
});
const signToken = (user) => {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
        sub: user.id,
        username: user.username,
        role: user.role,
        iat: now,
        exp: now + TOKEN_LIFETIME_SECONDS
    })).toString('base64url');
    const signature = crypto.createHmac('sha256', TOKEN_SECRET).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${signature}`;
};

// Verifica la firma y expiración de cada token antes de permitir el acceso a la API privada.
async function authenticate(req, res, next) {
    const authorization = req.get('authorization') || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return res.status(401).json({ error: 'Se requiere un token Bearer válido.' });

    const parts = match[1].split('.');
    if (parts.length !== 3) return res.status(401).json({ error: 'Token no válido.' });
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(`${parts[0]}.${parts[1]}`).digest();
    let supplied;
    let payload;
    try {
        supplied = Buffer.from(parts[2], 'base64url');
        payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
        return res.status(401).json({ error: 'Token no válido.' });
    }
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected) || !payload.sub || payload.exp <= Date.now() / 1000) {
        return res.status(401).json({ error: 'Token no válido o expirado.' });
    }
    try {
        const user = await getUser(payload.sub);
        if (!user) return res.status(401).json({ error: 'La cuenta asociada al token ya no está disponible.' });
        req.auth = { id: user.id, username: user.username, role: user.role };
        next();
    } catch (error) {
        handleError(res, error);
    }
}

// Limita las operaciones de escritura y administración al perfil administrador.
function requireAdmin(req, res, next) {
    if (req.auth.role !== 'admin') return res.status(403).json({ error: 'Esta operación requiere perfil administrador.' });
    next();
}

const publicUser = ({ id, username, name, email, role, created_at }) => ({ id, username, name, email, role, created_at });
const getUser = (id) => get('SELECT id, username, name, email, role FROM users WHERE id = ?', [id]);
const requiredText = (value, label) => {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} es obligatorio.`);
    return value.trim();
};
const positiveInteger = (value, label) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number <= 0) throw new Error(`${label} debe ser un entero positivo.`);
    return number;
};
const handleError = (res, error) => {
    if (error.message && error.message.includes('UNIQUE constraint failed')) {
        return res.status(409).json({ error: 'Ya existe un registro con ese código, usuario o inscripción.' });
    }
    if (error.message && error.message.includes('FOREIGN KEY constraint failed')) {
        return res.status(400).json({ error: 'La referencia indicada no existe o está siendo utilizada.' });
    }
    console.error(error);
    return res.status(500).json({ error: 'Ocurrió un error interno al procesar la solicitud.' });
};

app.get('/', (req, res) => res.sendFile(path.resolve(__dirname, 'public', 'index.html')));

// El registro público siempre crea usuarios de solo lectura; el inicio de sesión entrega un token firmado.
app.post('/api/auth/register', async (req, res) => {
    try {
        const username = requiredText(req.body.username, 'El usuario').toLowerCase();
        const name = requiredText(req.body.name, 'El nombre');
        const email = requiredText(req.body.email, 'El correo');
        const password = requiredText(req.body.password, 'La contraseña');
        if (password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
        const result = await run(
            'INSERT INTO users (username, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
            [username, name, email, await hashPassword(password), 'user']
        );
        res.status(201).json({ user: await getUser(result.lastID), message: 'Usuario registrado. Ya puede iniciar sesión.' });
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ese nombre de usuario ya está registrado.' });
        res.status(400).json({ error: error.message || 'No se pudo registrar el usuario.' });
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const username = requiredText(req.body.username, 'El usuario').toLowerCase();
        const password = requiredText(req.body.password, 'La contraseña');
        const user = await get('SELECT * FROM users WHERE username = ?', [username]);
        if (!user || !(await comparePassword(password, user.password_hash))) {
            return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        }
        res.json({ token: signToken(user), user: publicUser(user), expiresIn: TOKEN_LIFETIME_SECONDS });
    } catch (error) {
        res.status(400).json({ error: error.message || 'No se pudo iniciar sesión.' });
    }
});

// Las rutas siguientes solo se atienden después de autenticar el token de acceso.
app.use('/api', authenticate);

app.get('/api/auth/me', async (req, res) => {
    try {
        const user = await getUser(req.auth.id);
        if (!user) return res.status(401).json({ error: 'La cuenta ya no está disponible.' });
        res.json({ user });
    } catch (error) {
        handleError(res, error);
    }
});

app.put('/api/auth/password', async (req, res) => {
    try {
        const currentPassword = requiredText(req.body.currentPassword, 'La contraseña actual');
        const newPassword = requiredText(req.body.newPassword, 'La contraseña nueva');
        if (newPassword.length < 8) return res.status(400).json({ error: 'La contraseña nueva debe tener al menos 8 caracteres.' });
        const user = await get('SELECT password_hash FROM users WHERE id = ?', [req.auth.id]);
        if (!user || !(await comparePassword(currentPassword, user.password_hash))) {
            return res.status(400).json({ error: 'La contraseña actual no es correcta.' });
        }
        await run('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(newPassword), req.auth.id]);
        res.json({ message: 'Contraseña actualizada correctamente.' });
    } catch (error) {
        res.status(400).json({ error: error.message || 'No se pudo cambiar la contraseña.' });
    }
});

// El panel de configuración ofrece CRUD de cuentas únicamente a administradores.
app.get('/api/users', requireAdmin, async (req, res) => {
    try {
        const users = await all('SELECT id, username, name, email, role, created_at FROM users ORDER BY name');
        res.json(users);
    } catch (error) {
        handleError(res, error);
    }
});

app.get('/api/users/:id', requireAdmin, async (req, res) => {
    try {
        const user = await get('SELECT id, username, name, email, role, created_at FROM users WHERE id = ?', [req.params.id]);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
        res.json(user);
    } catch (error) {
        handleError(res, error);
    }
});

app.post('/api/users', requireAdmin, async (req, res) => {
    try {
        const username = requiredText(req.body.username, 'El usuario').toLowerCase();
        const name = requiredText(req.body.name, 'El nombre');
        const email = requiredText(req.body.email, 'El correo');
        const password = requiredText(req.body.password, 'La contraseña');
        const role = req.body.role;
        if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'El perfil debe ser admin o user.' });
        if (password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
        const result = await run(
            'INSERT INTO users (username, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
            [username, name, email, await hashPassword(password), role]
        );
        res.status(201).json(await get('SELECT id, username, name, email, role, created_at FROM users WHERE id = ?', [result.lastID]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ese nombre de usuario ya existe.' });
        res.status(400).json({ error: error.message || 'No se pudo crear el usuario.' });
    }
});

app.put('/api/users/:id', requireAdmin, async (req, res) => {
    try {
        const current = await getUser(req.params.id);
        if (!current) return res.status(404).json({ error: 'Usuario no encontrado.' });
        const username = req.body.username === undefined ? current.username : requiredText(req.body.username, 'El usuario').toLowerCase();
        const name = req.body.name === undefined ? current.name : requiredText(req.body.name, 'El nombre');
        const email = req.body.email === undefined ? current.email : requiredText(req.body.email, 'El correo');
        const role = req.body.role === undefined ? current.role : req.body.role;
        if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'El perfil debe ser admin o user.' });
        if (Number(req.params.id) === req.auth.id && role !== 'admin') return res.status(400).json({ error: 'No puede quitarse su propio perfil administrador.' });
        const otherAdmins = await get('SELECT COUNT(*) AS total FROM users WHERE role = ? AND id != ?', ['admin', req.params.id]);
        if (current.role === 'admin' && role !== 'admin' && otherAdmins.total === 0) {
            return res.status(400).json({ error: 'Debe existir al menos un administrador.' });
        }
        if (req.body.password !== undefined && String(req.body.password).length < 8) {
            return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
        }
        const passwordHash = req.body.password ? await hashPassword(req.body.password) : null;
        await run(
            `UPDATE users SET username = ?, name = ?, email = ?, role = ?${passwordHash ? ', password_hash = ?' : ''} WHERE id = ?`,
            passwordHash
                ? [username, name, email, role, passwordHash, req.params.id]
                : [username, name, email, role, req.params.id]
        );
        res.json(await get('SELECT id, username, name, email, role, created_at FROM users WHERE id = ?', [req.params.id]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ese nombre de usuario ya existe.' });
        handleError(res, error);
    }
});

app.delete('/api/users/:id', requireAdmin, async (req, res) => {
    try {
        if (Number(req.params.id) === req.auth.id) return res.status(400).json({ error: 'No puede eliminar su propia cuenta.' });
        const user = await getUser(req.params.id);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado.' });
        if (user.role === 'admin') {
            const admins = await get('SELECT COUNT(*) AS total FROM users WHERE role = ?', ['admin']);
            if (admins.total <= 1) return res.status(400).json({ error: 'Debe existir al menos un administrador.' });
        }
        await run('DELETE FROM users WHERE id = ?', [req.params.id]);
        res.json({ message: 'Usuario eliminado.' });
    } catch (error) {
        handleError(res, error);
    }
});

// Resumen estadístico para la portada y promedios, aprobados y reprobados por curso.
app.get('/api/stats/dashboard', async (req, res) => {
    try {
        const totals = await get(`
            SELECT
                (SELECT COUNT(*) FROM students) AS students,
                (SELECT COUNT(*) FROM courses) AS courses,
                (SELECT ROUND(AVG(final_grade), 2) FROM grades) AS average_grade
        `);
        res.json({ students: totals.students, courses: totals.courses, averageGrade: totals.average_grade || 0 });
    } catch (error) {
        handleError(res, error);
    }
});

app.get('/api/stats/courses', async (req, res) => {
    try {
        const stats = await all(`
            SELECT c.id, c.code, c.name,
                ROUND(AVG(g.final_grade), 2) AS average_grade,
                SUM(CASE WHEN g.final_grade >= 3 THEN 1 ELSE 0 END) AS approved,
                SUM(CASE WHEN g.final_grade < 3 THEN 1 ELSE 0 END) AS failed
            FROM courses c
            LEFT JOIN enrollments e ON e.course_id = c.id
            LEFT JOIN grades g ON g.enrollment_id = e.id
            GROUP BY c.id ORDER BY c.name
        `);
        res.json(stats.map((row) => ({ ...row, average_grade: row.average_grade || 0, approved: row.approved || 0, failed: row.failed || 0 })));
    } catch (error) {
        handleError(res, error);
    }
});

// Estudiantes: búsqueda por nombre/código, consulta individual y CRUD solo para administradores.
app.get('/api/students', async (req, res) => {
    try {
        const search = `%${String(req.query.search || '').trim()}%`;
        res.json(await all(
            'SELECT * FROM students WHERE name LIKE ? OR code LIKE ? ORDER BY name',
            [search, search]
        ));
    } catch (error) {
        handleError(res, error);
    }
});
app.get('/api/students/:id/grades', async (req, res) => {
    try {
        const rows = await all(`
            SELECT s.id AS student_id, s.code AS student_code, s.name AS student_name,
                c.id AS course_id, c.code AS course_code, c.name AS course_name,
                g.score1, g.weight1, g.score2, g.weight2, g.score3, g.weight3, g.final_grade
            FROM students s
            JOIN enrollments e ON e.student_id = s.id
            JOIN courses c ON c.id = e.course_id
            LEFT JOIN grades g ON g.enrollment_id = e.id
            WHERE s.id = ? ORDER BY c.name
        `, [req.params.id]);
        if (!rows.length && !(await get('SELECT id FROM students WHERE id = ?', [req.params.id]))) {
            return res.status(404).json({ error: 'Estudiante no encontrado.' });
        }
        res.json(rows);
    } catch (error) {
        handleError(res, error);
    }
});
app.get('/api/students/:id', async (req, res) => {
    try {
        const student = await get('SELECT * FROM students WHERE id = ?', [req.params.id]);
        if (!student) return res.status(404).json({ error: 'Estudiante no encontrado.' });
        res.json(student);
    } catch (error) {
        handleError(res, error);
    }
});
app.post('/api/students', requireAdmin, async (req, res) => {
    try {
        const values = [
            requiredText(req.body.code, 'El código'),
            requiredText(req.body.name, 'El nombre'),
            requiredText(req.body.email, 'El correo'),
            requiredText(req.body.program, 'El programa')
        ];
        const result = await run('INSERT INTO students (code, name, email, program) VALUES (?, ?, ?, ?)', values);
        res.status(201).json(await get('SELECT * FROM students WHERE id = ?', [result.lastID]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ya existe un estudiante con ese código.' });
        res.status(400).json({ error: error.message || 'No se pudo registrar el estudiante.' });
    }
});
app.put('/api/students/:id', requireAdmin, async (req, res) => {
    try {
        const current = await get('SELECT * FROM students WHERE id = ?', [req.params.id]);
        if (!current) return res.status(404).json({ error: 'Estudiante no encontrado.' });
        const values = ['code', 'name', 'email', 'program'].map((field) =>
            req.body[field] === undefined ? current[field] : requiredText(req.body[field], field)
        );
        await run('UPDATE students SET code = ?, name = ?, email = ?, program = ? WHERE id = ?', [...values, req.params.id]);
        res.json(await get('SELECT * FROM students WHERE id = ?', [req.params.id]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ya existe un estudiante con ese código.' });
        res.status(400).json({ error: error.message || 'No se pudo actualizar el estudiante.' });
    }
});
app.delete('/api/students/:id', requireAdmin, async (req, res) => {
    try {
        const result = await run('DELETE FROM students WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'Estudiante no encontrado.' });
        res.json({ message: 'Estudiante eliminado.' });
    } catch (error) {
        handleError(res, error);
    }
});

// Cursos: CRUD con validación de créditos y consulta de estudiantes matriculados.
app.get('/api/courses', async (req, res) => {
    try {
        res.json(await all('SELECT * FROM courses ORDER BY name'));
    } catch (error) {
        handleError(res, error);
    }
});
app.get('/api/courses/:id/students', async (req, res) => {
    try {
        const rows = await all(`
            SELECT s.id, s.code, s.name, s.email, s.program, g.final_grade
            FROM enrollments e
            JOIN students s ON s.id = e.student_id
            LEFT JOIN grades g ON g.enrollment_id = e.id
            WHERE e.course_id = ? ORDER BY s.name
        `, [req.params.id]);
        if (!rows.length && !(await get('SELECT id FROM courses WHERE id = ?', [req.params.id]))) {
            return res.status(404).json({ error: 'Curso no encontrado.' });
        }
        res.json(rows);
    } catch (error) {
        handleError(res, error);
    }
});
app.get('/api/courses/:id', async (req, res) => {
    try {
        const course = await get('SELECT * FROM courses WHERE id = ?', [req.params.id]);
        if (!course) return res.status(404).json({ error: 'Curso no encontrado.' });
        res.json(course);
    } catch (error) {
        handleError(res, error);
    }
});
app.post('/api/courses', requireAdmin, async (req, res) => {
    try {
        const credits = positiveInteger(req.body.credits, 'Los créditos');
        const values = [
            requiredText(req.body.code, 'El código'),
            requiredText(req.body.name, 'El nombre'),
            credits,
            requiredText(req.body.semester, 'El semestre')
        ];
        const result = await run('INSERT INTO courses (code, name, credits, semester) VALUES (?, ?, ?, ?)', values);
        res.status(201).json(await get('SELECT * FROM courses WHERE id = ?', [result.lastID]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ya existe un curso con ese código.' });
        res.status(400).json({ error: error.message || 'No se pudo registrar el curso.' });
    }
});
app.put('/api/courses/:id', requireAdmin, async (req, res) => {
    try {
        const current = await get('SELECT * FROM courses WHERE id = ?', [req.params.id]);
        if (!current) return res.status(404).json({ error: 'Curso no encontrado.' });
        const credits = req.body.credits === undefined ? current.credits : positiveInteger(req.body.credits, 'Los créditos');
        const values = [
            req.body.code === undefined ? current.code : requiredText(req.body.code, 'El código'),
            req.body.name === undefined ? current.name : requiredText(req.body.name, 'El nombre'),
            credits,
            req.body.semester === undefined ? current.semester : requiredText(req.body.semester, 'El semestre')
        ];
        await run('UPDATE courses SET code = ?, name = ?, credits = ?, semester = ? WHERE id = ?', [...values, req.params.id]);
        res.json(await get('SELECT * FROM courses WHERE id = ?', [req.params.id]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Ya existe un curso con ese código.' });
        res.status(400).json({ error: error.message || 'No se pudo actualizar el curso.' });
    }
});
app.delete('/api/courses/:id', requireAdmin, async (req, res) => {
    try {
        const result = await run('DELETE FROM courses WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'Curso no encontrado.' });
        res.json({ message: 'Curso eliminado.' });
    } catch (error) {
        handleError(res, error);
    }
});

// Inscripciones vinculan estudiantes y cursos; sus calificaciones ponderadas se calculan en el servidor.
app.get('/api/enrollments', async (req, res) => {
    try {
        res.json(await all(`
            SELECT e.id, e.student_id, s.code AS student_code, s.name AS student_name,
                e.course_id, c.code AS course_code, c.name AS course_name, e.enrolled_at,
                g.final_grade
            FROM enrollments e
            JOIN students s ON s.id = e.student_id
            JOIN courses c ON c.id = e.course_id
            LEFT JOIN grades g ON g.enrollment_id = e.id ORDER BY e.id DESC
        `));
    } catch (error) {
        handleError(res, error);
    }
});
app.post('/api/enrollments', requireAdmin, async (req, res) => {
    try {
        const studentId = positiveInteger(req.body.studentId, 'El estudiante');
        const courseId = positiveInteger(req.body.courseId, 'El curso');
        const result = await run('INSERT INTO enrollments (student_id, course_id) VALUES (?, ?)', [studentId, courseId]);
        res.status(201).json(await get(`
            SELECT e.id, e.student_id, e.course_id, s.name AS student_name, c.name AS course_name
            FROM enrollments e JOIN students s ON s.id = e.student_id JOIN courses c ON c.id = e.course_id
            WHERE e.id = ?
        `, [result.lastID]));
    } catch (error) {
        if (error.message && error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'El estudiante ya está inscrito en este curso.' });
        res.status(400).json({ error: error.message || 'No se pudo crear la inscripción.' });
    }
});
app.delete('/api/enrollments/:id', requireAdmin, async (req, res) => {
    try {
        const result = await run('DELETE FROM enrollments WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'Inscripción no encontrada.' });
        res.json({ message: 'Inscripción eliminada.' });
    } catch (error) {
        handleError(res, error);
    }
});
app.put('/api/enrollments/:id/grades', requireAdmin, async (req, res) => {
    try {
        const scores = [req.body.score1, req.body.score2, req.body.score3].map(Number);
        const weights = [req.body.weight1, req.body.weight2, req.body.weight3].map(Number);
        if (scores.some((score) => !Number.isFinite(score) || score < 0 || score > 5)) {
            return res.status(400).json({ error: 'Cada calificación parcial debe estar entre 0 y 5.' });
        }
        if (weights.some((weight) => !Number.isFinite(weight) || weight < 0) || Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 100) > 0.001) {
            return res.status(400).json({ error: 'Los porcentajes deben ser positivos y sumar exactamente 100.' });
        }
        const enrollment = await get('SELECT id FROM enrollments WHERE id = ?', [req.params.id]);
        if (!enrollment) return res.status(404).json({ error: 'Inscripción no encontrada.' });
        const finalGrade = scores.reduce((sum, score, index) => sum + score * weights[index] / 100, 0);
        await run(`
            INSERT INTO grades (enrollment_id, score1, weight1, score2, weight2, score3, weight3, final_grade)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(enrollment_id) DO UPDATE SET
                score1 = excluded.score1, weight1 = excluded.weight1,
                score2 = excluded.score2, weight2 = excluded.weight2,
                score3 = excluded.score3, weight3 = excluded.weight3,
                final_grade = excluded.final_grade
        `, [req.params.id, scores[0], weights[0], scores[1], weights[1], scores[2], weights[2], Number(finalGrade.toFixed(2))]);
        res.json(await get(`
            SELECT e.id AS enrollment_id, s.code AS student_code, s.name AS student_name,
                c.code AS course_code, c.name AS course_name, g.score1, g.weight1,
                g.score2, g.weight2, g.score3, g.weight3, g.final_grade
            FROM enrollments e JOIN students s ON s.id = e.student_id
            JOIN courses c ON c.id = e.course_id JOIN grades g ON g.enrollment_id = e.id
            WHERE e.id = ?
        `, [req.params.id]));
    } catch (error) {
        handleError(res, error);
    }
});

// Las rutas heredadas de personas también validan el token para no dejar endpoints públicos.
app.use('/personas', authenticate);

app.get('/personas', async (req, res) => {
    try {
        res.json(await all('SELECT * FROM Persona'));
    } catch (error) {
        handleError(res, error);
    }
});
app.get('/personas/:id', async (req, res) => {
    try {
        const person = await get('SELECT * FROM Persona WHERE id = ?', [req.params.id]);
        if (!person) return res.status(404).json({ error: 'Persona no encontrada.' });
        res.json(person);
    } catch (error) {
        handleError(res, error);
    }
});
app.post('/personas', requireAdmin, async (req, res) => {
    try {
        const values = [requiredText(req.body.nombres, 'Los nombres'), req.body.correo || null, req.body.telefono || null];
        const result = await run('INSERT INTO Persona (nombres, correo, telefono) VALUES (?, ?, ?)', values);
        res.status(201).json({ id: result.lastID, nombres: values[0], correo: values[1], telefono: values[2] });
    } catch (error) {
        res.status(400).json({ error: error.message || 'No se pudo registrar la persona.' });
    }
});
app.put('/personas/:id', requireAdmin, async (req, res) => {
    try {
        const values = [requiredText(req.body.nombres, 'Los nombres'), req.body.correo || null, req.body.telefono || null, req.params.id];
        const result = await run('UPDATE Persona SET nombres = ?, correo = ?, telefono = ? WHERE id = ?', values);
        if (!result.changes) return res.status(404).json({ error: 'Persona no encontrada.' });
        res.json({ id: Number(req.params.id), nombres: values[0], correo: values[1], telefono: values[2] });
    } catch (error) {
        res.status(400).json({ error: error.message || 'No se pudo actualizar la persona.' });
    }
});
app.delete('/personas/:id', requireAdmin, async (req, res) => {
    try {
        const result = await run('DELETE FROM Persona WHERE id = ?', [req.params.id]);
        if (!result.changes) return res.status(404).json({ error: 'Persona no encontrada.' });
        res.json({ message: 'Persona eliminada.' });
    } catch (error) {
        handleError(res, error);
    }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint no encontrado.' }));

// Espera la inicialización de SQLite antes de aceptar peticiones.
ready.then(() => {
    app.listen(PORT, () => {
        console.log(`Servidor disponible en http://localhost:${PORT}`);
        if (!process.env.JWT_SECRET) console.warn('JWT_SECRET no está configurado; los tokens se invalidarán al reiniciar el servidor.');
        if (!process.env.ADMIN_PASSWORD || !process.env.USER_PASSWORD) {
            console.log('Cuentas iniciales: admin / Admin123! y usuario / Usuario123! (cambie las contraseñas en un entorno real).');
        }
    });
}).catch((error) => {
    console.error('No se pudo inicializar SQLite:', error);
    process.exitCode = 1;
});
