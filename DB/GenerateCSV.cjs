const fs = require('fs');
const path = require('path');
const { stringify } = require('csv-stringify/sync');
const { getPool } = require('./db');
const OUTPUT_DIR = path.join(__dirname, '..', 'Data');

const ShopifyProducts = path.join(OUTPUT_DIR, 'Shopify_Products.csv');
const CurrentProducts = path.join(OUTPUT_DIR, 'Current_Shopify_Products.csv');

async function writeQueryToCSV(pool, sqlQuery, outputPath) {
  const result = await pool.request().query(sqlQuery);

  let csvContent;

  if (!result.recordset || result.recordset.length === 0) {
    const headers = result.recordset?.columns
      ? Object.keys(result.recordset.columns)
      : [];

    csvContent = stringify([], {
      header: true,
      columns: headers
    });
  } else {
    csvContent = stringify(result.recordset, { header: true });
  }

  fs.writeFileSync(outputPath, csvContent);
}





async function run() {
  let pool;
      const shopifyQuery = `
      --EXEC  bsp_UpdateShopifyProductFeed
      WITH VariantsWithOptions AS (
          SELECT *,
              CONCAT(
                  ISNULL([Option1 Name], ''), '|', ISNULL([Option1 Value], ''), '|',
                  ISNULL([Option2 Name], ''), '|', ISNULL([Option2 Value], ''), '|',
                  ISNULL([Option3 Name], ''), '|', ISNULL([Option3 Value], '')
              ) AS OptionSignature
          FROM dbo.ShopifyProductFeed
      ),


      TitlesWithUniqueOptions AS (
          SELECT Title
          FROM VariantsWithOptions
          GROUP BY Title, OptionSignature
          HAVING COUNT(*) = 1
      )

      SELECT * FROM ShopifyProductFeed
      WHERE Handle <> ''
      --AND Title NOT IN ('Resin Set Medium Sweeping Broom', 'Resin Set Soft Sweeping Broom')
      ORDER BY Handle



    `;


    const masterQuery = `
    
    SELECT * FROM  CurrentShopifyProducts

      
    `;
  try {
    const pool = await getPool();
    
    await writeQueryToCSV(pool, shopifyQuery, ShopifyProducts);
    await writeQueryToCSV(pool, masterQuery, CurrentProducts);
    
  } catch (err) {
    console.error('❌ Error generating CSVs:', err);
    process.exit(1);
  } finally {
    const pool = await getPool();
    await pool.close();
}
}

run();
