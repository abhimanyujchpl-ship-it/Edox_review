const { Client } = require('pg');

const setupDb = async () => {
  // Try different password combinations for postgres user
  const passwords = ['1234', '12345', 'postgres', '', 'password', 'admin', 'tds'];
  
  let client;
  let lastError;
  
  for (const pwd of passwords) {
    try {
      console.log(`Trying to connect with postgres password: '${pwd}'...`);
      client = new Client({
        host: 'localhost',
        port: 5432,
        user: 'postgres',
        password: pwd,
        database: 'postgres'
      });
      
      await client.connect();
      console.log('✅ Connected to PostgreSQL');
      break;
    } catch (err) {
      lastError = err;
      console.log(`❌ Failed: ${err.message.split('\n')[0]}`);
    }
  }
  
  if (!client) {
    console.error('\n❌ Could not connect to PostgreSQL.');
    console.error('Last error:', lastError?.message || 'Unknown error');
    console.error('\nPlease ensure:');
    console.error('1. PostgreSQL 18 is running');
    console.error('2. You can verify with: Get-Process postgres');
    console.error('3. Try resetting postgres password if needed');
    process.exit(1);
  }
  
  try {
    // Drop and recreate user
    try {
      await client.query('DROP USER IF EXISTS tds');
    } catch (err) {
      console.log('(User tds did not exist)');
    }
    
    // Create user
    await client.query('CREATE USER tds WITH PASSWORD \'tds\' CREATEDB');
    console.log('✅ Created user: tds');
    
    // Drop and recreate database
    try {
      await client.query('DROP DATABASE IF EXISTS tds_recon');
    } catch (err) {
      console.log('(Database tds_recon did not exist)');
    }
    
    // Create database
    await client.query('CREATE DATABASE tds_recon OWNER tds');
    console.log('✅ Created database: tds_recon');
    
    // Grant all privileges
    await client.query('GRANT ALL PRIVILEGES ON DATABASE tds_recon TO tds');
    console.log('✅ Granted privileges to tds');
    
    console.log('\n✅ Database setup complete!');
    console.log('You can now run: npm run seed');
    
    await client.end();
  } catch (err) {
    console.error('Error during setup:', err);
    await client.end();
    process.exit(1);
  }
};

setupDb();
