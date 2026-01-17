const sql = require('mssql');
require('dotenv-safe').config({ quiet: true });
const config = {
  user: process.env.DBUSER,
  password: process.env.DBPASSWORD,
  server: process.env.DBSERVER, 
  database: process.env.DBDATABASE,
  options: {
    encrypt: true,            // true if Azure SQL
    trustServerCertificate: true // true for local/dev
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 3000000
  }
};

let poolPromise; 

function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(config)
      .connect()
      .then(pool => {
        return pool;
      })
      .catch(err => console.log('Database Connection Failed! ', err));
  }
  return poolPromise;
}

module.exports = { sql, getPool };