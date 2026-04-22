const express = require('express');
const mysql = require('mysql2/promise');
const dns = require('dns').promises;
const crypto = require('crypto');
const cors = require('cors');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;
const dbHost = process.env.DB_HOST || '127.0.0.1';
const dbPort = Number(process.env.DB_PORT || 3306);
const dbUser = process.env.DB_USER || 'root';
const dbPassword = process.env.DB_PASSWORD || '';
const dbName = process.env.DB_NAME || 'todolist';
const appBaseUrl = process.env.APP_BASE_URL || 'http://localhost:5000';
const emailActionSecret = process.env.EMAIL_ACTION_SECRET || 'change-me';

let db;

app.use(cors());
app.use(express.json());

const toDateKey = (value) => new Date(value).toISOString().split('T')[0];
const normalizeRow = (row) => JSON.parse(
    JSON.stringify(row, (_, value) => (typeof value === 'bigint' ? value.toString() : value))
);
const isValidEmail = (email) => {
    if (!email || typeof email !== 'string') return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
};
const isValidIsoDate = (dateText) => /^\d{4}-\d{2}-\d{2}$/.test(dateText);
const buildActionToken = ({ taskId, status, date }) => {
    const data = `${taskId}:${status}:${date}`;
    return crypto.createHmac('sha256', emailActionSecret).update(data).digest('hex');
};
const isValidActionToken = ({ taskId, status, date, token }) => {
    if (!token) return false;
    const expectedToken = buildActionToken({ taskId, status, date });
    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
};
const mxValidationCache = new Map();
const hasValidMxRecord = async (email) => {
    const domain = email.split('@')[1];
    if (!domain) return false;

    if (mxValidationCache.has(domain)) {
        return mxValidationCache.get(domain);
    }

    try {
        const records = await dns.resolveMx(domain);
        const valid = Array.isArray(records) && records.length > 0;
        mxValidationCache.set(domain, valid);
        return valid;
    } catch (_error) {
        mxValidationCache.set(domain, false);
        return false;
    }
};

const initDatabase = async () => {
    const bootstrap = await mysql.createConnection({
        host: dbHost,
        port: dbPort,
        user: dbUser,
        password: dbPassword,
        multipleStatements: true
    });

    await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\``);
    await bootstrap.end();

    db = mysql.createPool({
        host: dbHost,
        port: dbPort,
        user: dbUser,
        password: dbPassword,
        database: dbName,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0
    });

    await db.query(`CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await db.query(`CREATE TABLE IF NOT EXISTS tasks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        start_date DATE NOT NULL,
        duration INT NOT NULL,
        status ENUM('active', 'completed') DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_tasks_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await db.query(`CREATE TABLE IF NOT EXISTS checkins (
        id INT AUTO_INCREMENT PRIMARY KEY,
        task_id INT NOT NULL,
        checkin_date DATE NOT NULL,
        status ENUM('yes', 'no') NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_checkins_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        UNIQUE KEY uniq_task_day (task_id, checkin_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    console.log(`Connected to MySQL database: ${dbName}`);
};

// Email Configuration (Transporter)
// NOTE: For a real app, users would use environment variables.
// Using a mock account for demonstration or ethereal.email
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.ethereal.email',
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: {
        user: process.env.SMTP_USER || 'mock_user_id',
        pass: process.env.SMTP_PASS || 'mock_pass'
    }
});

const sendDailyProfileUpdateEmails = async () => {
    const today = toDateKey(new Date());
    const [users] = await db.query(`
        SELECT
            u.id,
            u.name,
            u.email,
            COUNT(DISTINCT t.id) AS total_tasks,
            COALESCE(SUM(CASE WHEN t.status = 'active' THEN 1 ELSE 0 END), 0) AS active_tasks,
            COALESCE(SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_tasks,
            COALESCE(SUM(CASE WHEN c.status = 'yes' THEN 1 ELSE 0 END), 0) AS yes_checkins,
            COALESCE(SUM(CASE WHEN c.status = 'no' THEN 1 ELSE 0 END), 0) AS no_checkins
        FROM users u
        LEFT JOIN tasks t ON t.user_id = u.id
        LEFT JOIN checkins c ON c.task_id = t.id
        GROUP BY u.id, u.name, u.email
        ORDER BY u.id DESC
    `);

    if (users.length === 0) {
        return { sent: 0, failed: 0, message: 'No users found for daily profile update.' };
    }

    let sent = 0;
    let failed = 0;
    let skippedInvalid = 0;
    const failedRecipients = [];

    for (const profile of users) {
        const recipient = (profile.email || '').trim().toLowerCase();
        if (!isValidEmail(recipient) || !(await hasValidMxRecord(recipient))) {
            skippedInvalid += 1;
            failedRecipients.push({
                userId: profile.id,
                email: profile.email,
                reason: 'Invalid or undeliverable email domain'
            });
            continue;
        }

        const html = `
            <h3>Hi ${profile.name}, here is your daily profile update</h3>
            <ul>
                <li>Total tasks: ${profile.total_tasks}</li>
                <li>Active tasks: ${profile.active_tasks}</li>
                <li>Completed tasks: ${profile.completed_tasks}</li>
                <li>Check-ins marked yes: ${profile.yes_checkins}</li>
                <li>Check-ins marked no: ${profile.no_checkins}</li>
            </ul>
            <p>Keep going. Your consistency creates results.</p>
        `;

        const [taskRows] = await db.query(`
            SELECT
                t.id,
                t.title,
                t.start_date,
                t.duration,
                t.status,
                COALESCE(SUM(CASE WHEN c.status = 'yes' THEN 1 ELSE 0 END), 0) AS yes_count,
                COALESCE(SUM(CASE WHEN c.status = 'no' THEN 1 ELSE 0 END), 0) AS no_count,
                COALESCE(MAX(CASE WHEN c.checkin_date = ? THEN c.status ELSE NULL END), '') AS today_status
            FROM tasks t
            LEFT JOIN checkins c ON c.task_id = t.id
            WHERE t.user_id = ?
            GROUP BY t.id, t.title, t.start_date, t.duration, t.status
            ORDER BY t.id ASC
        `, [today, profile.id]);

        const taskDetailsHtml = taskRows.length === 0
            ? '<p>No tasks available for this profile.</p>'
            : taskRows.map((task, index) => {
                const doneToken = buildActionToken({ taskId: task.id, status: 'yes', date: today });
                const notDoneToken = buildActionToken({ taskId: task.id, status: 'no', date: today });
                const doneUrl = `${appBaseUrl}/api/email/checkin-response?taskId=${task.id}&status=yes&date=${today}&token=${doneToken}`;
                const notDoneUrl = `${appBaseUrl}/api/email/checkin-response?taskId=${task.id}&status=no&date=${today}&token=${notDoneToken}`;

                return `
                    <hr />
                    <h4>Task ${index + 1}: ${task.title}</h4>
                    <ul>
                        <li>Task ID: ${task.id}</li>
                        <li>Start Date: ${toDateKey(task.start_date)}</li>
                        <li>Duration: ${task.duration} days</li>
                        <li>Task Status: ${task.status}</li>
                        <li>Done Count: ${task.yes_count}</li>
                        <li>Not Done Count: ${task.no_count}</li>
                        <li>Today's Check-in: ${task.today_status || 'not updated'}</li>
                    </ul>
                    <p>
                        <a href="${doneUrl}" style="padding:10px 14px;background:#16a34a;color:#fff;text-decoration:none;border-radius:6px;margin-right:8px;display:inline-block;">Mark Today Done</a>
                        <a href="${notDoneUrl}" style="padding:10px 14px;background:#dc2626;color:#fff;text-decoration:none;border-radius:6px;display:inline-block;">Mark Today Not Done</a>
                    </p>
                `;
            }).join('');

        const fullHtml = `${html}${taskDetailsHtml}`;
        const plainTaskDetails = taskRows.length === 0
            ? 'No tasks available for this profile.'
            : taskRows.map((task, index) => {
                const doneToken = buildActionToken({ taskId: task.id, status: 'yes', date: today });
                const notDoneToken = buildActionToken({ taskId: task.id, status: 'no', date: today });
                const doneUrl = `${appBaseUrl}/api/email/checkin-response?taskId=${task.id}&status=yes&date=${today}&token=${doneToken}`;
                const notDoneUrl = `${appBaseUrl}/api/email/checkin-response?taskId=${task.id}&status=no&date=${today}&token=${notDoneToken}`;
                return [
                    `Task ${index + 1}: ${task.title}`,
                    `Task ID: ${task.id}`,
                    `Start Date: ${toDateKey(task.start_date)}`,
                    `Duration: ${task.duration} days`,
                    `Task Status: ${task.status}`,
                    `Done Count: ${task.yes_count}`,
                    `Not Done Count: ${task.no_count}`,
                    `Today's Check-in: ${task.today_status || 'not updated'}`,
                    `Mark Today Done: ${doneUrl}`,
                    `Mark Today Not Done: ${notDoneUrl}`,
                ].join('\n');
            }).join('\n\n');

        try {
            await transporter.sendMail({
                from: process.env.SMTP_FROM || '"DoneDaily" <noreply@donedaily.app>',
                to: recipient,
                subject: 'Your Daily Profile Update',
                text: `Hi ${profile.name}. Total tasks: ${profile.total_tasks}, Active: ${profile.active_tasks}, Completed: ${profile.completed_tasks}, Yes check-ins: ${profile.yes_checkins}, No check-ins: ${profile.no_checkins}\n\n${plainTaskDetails}`,
                html: fullHtml
            });
            sent += 1;
        } catch (error) {
            failed += 1;
            failedRecipients.push({
                userId: profile.id,
                email: recipient,
                reason: error.message
            });
            console.error(`Daily profile email failed for ${recipient}:`, error.message);
        }
    }

    return {
        sent,
        failed,
        skippedInvalid,
        failedRecipients,
        message: 'Daily profile update processing completed.'
    };
};

// API Routes

// Get all users
app.get('/api/users', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT id, name, email FROM users ORDER BY id DESC`);
        res.json(normalizeRow(rows));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Create or update profile
app.post('/api/profile', async (req, res) => {
    const { name, email } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
        return res.status(400).json({ error: 'Invalid email address format' });
    }

    if (!(await hasValidMxRecord(cleanEmail))) {
        return res.status(400).json({ error: 'Email domain is not deliverable (MX lookup failed)' });
    }

    try {
        await db.query(
            `INSERT INTO users (name, email) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE name = VALUES(name)`,
            [name, cleanEmail]
        );
        const [rows] = await db.query(`SELECT id FROM users WHERE email = ? LIMIT 1`, [cleanEmail]);
        res.json({ id: rows[0].id, name, email: cleanEmail });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get user tasks
app.get('/api/tasks/:userId', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT * FROM tasks WHERE user_id = ? ORDER BY id DESC`, [req.params.userId]);
        res.json(normalizeRow(rows));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get all tasks
app.get('/api/tasks-all', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT * FROM tasks ORDER BY id DESC`);
        res.json(normalizeRow(rows));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Add new task
app.post('/api/tasks', async (req, res) => {
    const { user_id, title, start_date, duration } = req.body;
    try {
        const [result] = await db.query(
            `INSERT INTO tasks (user_id, title, start_date, duration) VALUES (?, ?, ?, ?)`,
            [user_id, title, start_date, duration]
        );
        res.json({ id: result.insertId, title, start_date, duration });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Submit Check-in
app.post('/api/checkin', async (req, res) => {
    const { task_id, date, status } = req.body;
    try {
        const [result] = await db.query(
            `INSERT INTO checkins (task_id, checkin_date, status) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE status = VALUES(status)`,
            [task_id, date, status]
        );
        res.json({ id: result.insertId || null, status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Trigger daily profile update email to all users
app.post('/api/email/daily-profile-update', async (req, res) => {
    try {
        const result = await sendDailyProfileUpdateEmails();
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Email action endpoint: task-wise today's check-in update from email links
app.get('/api/email/checkin-response', async (req, res) => {
    const { taskId, status, date, token } = req.query;
    const normalizedStatus = (status || '').toString().trim().toLowerCase();
    const normalizedDate = (date || '').toString().trim();
    const numericTaskId = Number(taskId);

    if (!Number.isInteger(numericTaskId) || numericTaskId <= 0) {
        return res.status(400).send('<h3>Invalid task ID.</h3>');
    }

    if (!['yes', 'no'].includes(normalizedStatus)) {
        return res.status(400).send('<h3>Invalid status value.</h3>');
    }

    if (!isValidIsoDate(normalizedDate)) {
        return res.status(400).send('<h3>Invalid date format.</h3>');
    }

    if (!isValidActionToken({ taskId: numericTaskId, status: normalizedStatus, date: normalizedDate, token: (token || '').toString() })) {
        return res.status(403).send('<h3>Invalid or expired action token.</h3>');
    }

    try {
        const [tasks] = await db.query('SELECT id, title FROM tasks WHERE id = ? LIMIT 1', [numericTaskId]);
        if (tasks.length === 0) {
            return res.status(404).send('<h3>Task not found.</h3>');
        }

        await db.query(
            `INSERT INTO checkins (task_id, checkin_date, status) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE status = VALUES(status)`,
            [numericTaskId, normalizedDate, normalizedStatus]
        );

        return res.send(`<h3>Update Saved</h3><p>Task: <b>${tasks[0].title}</b></p><p>Date: <b>${normalizedDate}</b></p><p>Status: <b>${normalizedStatus.toUpperCase()}</b></p><p>You can close this page.</p>`);
    } catch (err) {
        return res.status(500).send('<h3>Unable to update task check-in.</h3>');
    }
});

// Get Stats
app.get('/api/stats/:taskId', async (req, res) => {
    const taskId = req.params.taskId;

    try {
        const [tasks] = await db.query(`SELECT * FROM tasks WHERE id = ? LIMIT 1`, [taskId]);
        if (tasks.length === 0) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const task = tasks[0];
        const [checkins] = await db.query(`SELECT * FROM checkins WHERE task_id = ?`, [taskId]);

        const totalRequired = task.duration;
        const completedDays = checkins.filter((c) => c.status === 'yes').length;
        const missedDays = checkins.filter((c) => c.status === 'no').length;

        const start = new Date(task.start_date);
        const now = new Date();
        const elapsed = Math.floor((now - start) / (1000 * 60 * 60 * 24));

        const checkinDates = new Set(checkins.map((c) => toDateKey(c.checkin_date)));
        let autoMissed = 0;
        for (let i = 0; i < elapsed; i++) {
            const dateHeader = new Date(start);
            dateHeader.setDate(start.getDate() + i);
            const dateStr = toDateKey(dateHeader);
            if (!checkinDates.has(dateStr)) {
                autoMissed++;
            }
        }

        const totalMissed = missedDays + autoMissed;
        const extraDaysRequired = totalMissed;

        res.json(normalizeRow({
            title: task.title,
            duration: task.duration,
            completed: completedDays,
            missed: totalMissed,
            extraDays: extraDaysRequired,
            progress: Math.min(100, Math.round((completedDays / totalRequired) * 100))
        }));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Daily 10 PM Cron Job
cron.schedule('0 22 * * *', async () => {
    console.log('Running daily 10 PM reminder...');

    try {
        const [rows] = await db.query(`SELECT t.*, u.email, u.name FROM tasks t
                                       JOIN users u ON t.user_id = u.id
                                       WHERE t.status = 'active'`);

        rows.forEach((task) => {
            const mailOptions = {
                from: '"Task Reminder" <noreply@todoapp.com>',
                to: task.email,
                subject: `Time to update: ${task.title}`,
                text: `Hi ${task.name}, did you complete your task "${task.title}" today? Please update the app!`,
                html: `<p>Hi ${task.name},</p><p>Did you complete your task <b>${task.title}</b> today?</p>
                       <p>Visit the app to mark your progress: <a href="http://localhost:5173/checkin/${task.id}">Check-in Now</a></p>`
            };

            transporter.sendMail(mailOptions, (error, info) => {
                if (error) console.log(`Email failed for ${task.email}:`, error);
                else console.log(`Email sent to ${task.email}: ${info.messageId}`);
            });
        });
    } catch (err) {
        console.error('Cron query error:', err);
    }
});

// Daily profile summary cron at 9 PM
cron.schedule('0 21 * * *', async () => {
    console.log('Running daily profile update emails...');
    try {
        const result = await sendDailyProfileUpdateEmails();
        console.log(`Daily profile update done. Sent: ${result.sent}, Failed: ${result.failed}`);
    } catch (err) {
        console.error('Daily profile update cron error:', err.message);
    }
});

const startServer = async () => {
    try {
        await initDatabase();
        app.listen(port, () => {
            console.log(`Server running on port ${port}`);
        });
    } catch (err) {
        console.error('Failed to initialize MySQL connection:', err.message);
        process.exit(1);
    }
};

startServer();
