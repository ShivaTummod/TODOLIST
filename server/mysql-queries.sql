-- Select the database
USE todolist;

-- Show all databases
SHOW DATABASES;

-- Show all tables in todolist
SHOW TABLES;

-- Show table structure
DESCRIBE users;
DESCRIBE tasks;
DESCRIBE checkins;

-- Insert sample data
INSERT INTO users (name, email) VALUES ('Shiva', 'shiva@example.com');

INSERT INTO tasks (user_id, title, start_date, duration, status)
VALUES (1, 'Morning Workout', CURDATE(), 30, 'active');

INSERT INTO checkins (task_id, checkin_date, status)
VALUES (1, CURDATE(), 'yes')
ON DUPLICATE KEY UPDATE status = VALUES(status);

-- Read data
SELECT * FROM users ORDER BY id DESC;
SELECT * FROM tasks ORDER BY id DESC;
SELECT * FROM checkins ORDER BY id DESC;

-- Join query for clear table list output
SELECT
    u.id AS user_id,
    u.name,
    u.email,
    t.id AS task_id,
    t.title,
    t.start_date,
    t.duration,
    t.status AS task_status,
    c.id AS checkin_id,
    c.checkin_date,
    c.status AS checkin_status
FROM users u
LEFT JOIN tasks t ON t.user_id = u.id
LEFT JOIN checkins c ON c.task_id = t.id
ORDER BY u.id DESC, t.id DESC, c.id DESC;
