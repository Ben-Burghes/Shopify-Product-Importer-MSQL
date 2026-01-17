require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

async function generateToken() {
  const shopifyUrl = new URL(process.env.SHOPIFY_URL);
  const tokenUrl = `${shopifyUrl.origin}/admin/oauth/access_token`;

  const res = await fetch(
    tokenUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: process.env.CLIENT_ID,
        client_secret: process.env.CLIENT_SECRET,
        grant_type: "client_credentials"
      })
    }
  );

  const data = await res.json();

  if (!data.access_token) {
    console.error("Failed to get token:");
    console.error(JSON.stringify(data, null, 2));
    process.exit(1);
  }

  const envPath = path.resolve(__dirname, '.env');

  let envContent = '';
  try {
    envContent = fs.readFileSync(envPath, 'utf8');
  } catch (error) {
    // If file doesn't exist, we'll create it.
    if (error.code !== 'ENOENT') {
        console.error(`Error reading .env file at ${envPath}:`, error.message);
        process.exit(1);
    }
  }

  const newAccessToken = data.access_token;
  
  let updatedEnvContent = envContent;
  // Check if the token variable exists and update it
  if (/^SHOPIFY_ACCESS_TOKEN\s*=/m.test(envContent)) {
      updatedEnvContent = envContent.replace(
        /^SHOPIFY_ACCESS_TOKEN\s*=\s*.*/m,
        `SHOPIFY_ACCESS_TOKEN = ${newAccessToken}`
      );
  } else {
      // If it doesn't exist, add it to the end of the file
      updatedEnvContent += `\nSHOPIFY_ACCESS_TOKEN = ${newAccessToken}`;
  }


  try {
    fs.writeFileSync(envPath, updatedEnvContent);
    console.log('\nSHOPIFY_ACCESS_TOKEN updated in .env\n');
  } catch (error) {
    console.error(`Error writing to .env file at ${envPath}:`, error.message);
    process.exit(1);
  }
}

generateToken().catch(err => {
    console.error("Error during token generation:", err);
    process.exit(1);
});
