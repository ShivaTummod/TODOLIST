const mysql = require('mysql2/promise');
require('dotenv').config();

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  const typoFixes = [
    ['gmail.cpm', 'gmail.com'],
    ['gmail.con', 'gmail.com'],
    ['gamil.com', 'gmail.com'],
    ['gmial.com', 'gmail.com'],
  ];

  let fixed = 0;
  for (const [fromDomain, toDomain] of typoFixes) {
    const [before] = await db.query(
      'SELECT id, email FROM users WHERE email LIKE ?',
      [`%${fromDomain}%`]
    );

    if (before.length > 0) {
      await db.query(
        'UPDATE users SET email = REPLACE(email, ?, ?) WHERE email LIKE ?',
        [fromDomain, toDomain, `%${fromDomain}%`]
      );
      fixed += before.length;
    }
  }

  const [after] = await db.query('SELECT id, email FROM users ORDER BY id DESC');
  console.log(JSON.stringify({ fixed, users: after }, null, 2));

  await db.end();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
