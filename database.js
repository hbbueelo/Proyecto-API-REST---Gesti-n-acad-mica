// Centraliza la conexión SQLite y prepara las tablas necesarias al iniciar el servidor.
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const crypto = require('crypto');

const dbPath = path.resolve(__dirname, 'bd_personas.sqlite');
const db = new sqlite3.Database(dbPath);

// Convierte las operaciones de callback de sqlite3 en promesas para usarlas con async/await.
const run = (sql, params = []) => new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
        if (error) return reject(error);
        resolve({ lastID: this.lastID, changes: this.changes });
    });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

// Las contraseñas se guardan con scrypt; el salt aleatorio se almacena junto al hash.
function hashPassword(password) {
    return new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(16).toString('hex');
        crypto.scrypt(password, salt, 64, (error, derivedKey) => {
            if (error) return reject(error);
            resolve(`${salt}:${derivedKey.toString('hex')}`);
        });
    });
}

// Se conserva Persona para no perder la funcionalidad existente y se crean las tablas académicas.
const ready = new Promise((resolve, reject) => {
    db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS Persona (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombres TEXT NOT NULL,
            correo TEXT,
            telefono TEXT
        );
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            email TEXT,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            program TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS courses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            credits INTEGER NOT NULL CHECK (credits > 0),
            semester TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS enrollments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
            enrolled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (student_id, course_id)
        );
        CREATE TABLE IF NOT EXISTS grades (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            enrollment_id INTEGER NOT NULL UNIQUE REFERENCES enrollments(id) ON DELETE CASCADE,
            score1 REAL NOT NULL,
            weight1 REAL NOT NULL,
            score2 REAL NOT NULL,
            weight2 REAL NOT NULL,
            score3 REAL NOT NULL,
            weight3 REAL NOT NULL,
            final_grade REAL NOT NULL
        );
    `, async (error) => {
        if (error) return reject(error);
        try {
            // Crea credenciales de demostración únicamente cuando la base de datos está vacía.
            const accounts = [
                { username: 'admin', name: 'Administrador', email: 'admin@uts.edu.co', password: process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url'), role: 'admin' },
                { username: 'usuario', name: 'Usuario Global', email: 'usuario@uts.edu.co', password: process.env.USER_PASSWORD || crypto.randomBytes(12).toString('base64url'), role: 'user' }
            ];
            const createdAccounts = [];
            for (const account of accounts) {
                const exists = await get('SELECT id FROM users WHERE username = ?', [account.username]);
                if (!exists) {
                    await run(
                        'INSERT INTO users (username, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
                        [account.username, account.name, account.email, await hashPassword(account.password), account.role]
                    );
                    createdAccounts.push(account);
                }
            }
            if (createdAccounts.length) {
                console.log('Credenciales iniciales (guárdelas y cámbielas tras ingresar):');
                createdAccounts.forEach((account) => console.log(`  ${account.role}: ${account.username} / ${account.password}`));
                if (process.env.ADMIN_PASSWORD || process.env.USER_PASSWORD) {
                    console.log('Use ADMIN_PASSWORD y USER_PASSWORD para definir claves de inicio conocidas antes de crear la base.');
                }
            }

            // Datos académicos de demostración: se crean una sola vez y no reemplazan registros existentes.
            const demoStudents = [
                { code: 'EST-001', name: 'María Fernanda Gómez', email: 'maria.gomez@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' },
                { code: 'EST-002', name: 'Juan Sebastián Rodríguez', email: 'juan.rodriguez@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' },
                { code: 'EST-003', name: 'Laura Valentina Pérez', email: 'laura.perez@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' },
                { code: 'EST-004', name: 'Andrés Felipe Martínez', email: 'andres.martinez@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' },
                { code: 'EST-005', name: 'Sofía Alejandra Ramírez', email: 'sofia.ramirez@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' },
                { code: 'EST-006', name: 'Carlos Eduardo Torres', email: 'carlos.torres@uts.edu.co', program: 'Tecnología en Desarrollo de Sistemas Informáticos' }
            ];
            const demoCourses = [
                { code: 'WEB-301', name: 'Programación Web', credits: 4, semester: '2026-2' },
                { code: 'BD-205', name: 'Bases de Datos', credits: 3, semester: '2026-2' },
                { code: 'ALG-102', name: 'Algoritmos y Estructuras', credits: 4, semester: '2026-1' },
                { code: 'RED-220', name: 'Redes y Comunicaciones', credits: 3, semester: '2026-2' },
                { code: 'SOF-310', name: 'Ingeniería de Software', credits: 3, semester: '2026-2' }
            ];

            const studentCount = await get('SELECT COUNT(*) AS total FROM students');
            if (studentCount.total === 0) {
                for (const student of demoStudents) {
                    await run(
                        'INSERT INTO students (code, name, email, program) VALUES (?, ?, ?, ?)',
                        [student.code, student.name, student.email, student.program]
                    );
                }
            }

            const courseCount = await get('SELECT COUNT(*) AS total FROM courses');
            if (courseCount.total === 0) {
                for (const course of demoCourses) {
                    await run(
                        'INSERT INTO courses (code, name, credits, semester) VALUES (?, ?, ?, ?)',
                        [course.code, course.name, course.credits, course.semester]
                    );
                }
            }

            // Cada inscripción demuestra una combinación estudiante-curso con calificaciones ponderadas.
            const enrollmentCount = await get('SELECT COUNT(*) AS total FROM enrollments');
            if (enrollmentCount.total === 0) {
                const assignments = [
                    ['EST-001', 'WEB-301', [4.2, 20, 4.5, 30, 4.8, 50]],
                    ['EST-001', 'BD-205', [3.8, 20, 4.0, 30, 4.2, 50]],
                    ['EST-002', 'WEB-301', [3.5, 20, 3.8, 30, 4.0, 50]],
                    ['EST-002', 'ALG-102', [2.5, 20, 2.8, 30, 3.0, 50]],
                    ['EST-003', 'WEB-301', [4.8, 20, 4.5, 30, 4.7, 50]],
                    ['EST-003', 'RED-220', [3.9, 20, 4.2, 30, 4.0, 50]],
                    ['EST-004', 'BD-205', [2.2, 20, 2.5, 30, 2.8, 50]],
                    ['EST-004', 'SOF-310', [3.2, 20, 3.5, 30, 3.8, 50]],
                    ['EST-005', 'ALG-102', [4.0, 20, 4.2, 30, 4.3, 50]],
                    ['EST-005', 'RED-220', [4.5, 20, 4.3, 30, 4.6, 50]],
                    ['EST-006', 'WEB-301', [2.8, 20, 3.0, 30, 2.9, 50]],
                    ['EST-006', 'SOF-310', [3.7, 20, 3.9, 30, 4.1, 50]]
                ];

                for (const [studentCode, courseCode, values] of assignments) {
                    const student = await get('SELECT id FROM students WHERE code = ?', [studentCode]);
                    const course = await get('SELECT id FROM courses WHERE code = ?', [courseCode]);
                    if (!student || !course) continue;

                    const enrollment = await run(
                        'INSERT INTO enrollments (student_id, course_id) VALUES (?, ?)',
                        [student.id, course.id]
                    );
                    const finalGrade = Number((
                        values[0] * values[1] / 100 +
                        values[2] * values[3] / 100 +
                        values[4] * values[5] / 100
                    ).toFixed(2));
                    await run(
                        `INSERT INTO grades
                            (enrollment_id, score1, weight1, score2, weight2, score3, weight3, final_grade)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                        [enrollment.lastID, values[0], values[1], values[2], values[3], values[4], values[5], finalGrade]
                    );
                }
            }

            resolve();
        } catch (seedError) {
            reject(seedError);
        }
    });
});

module.exports = { db, ready, run, get, hashPassword };
