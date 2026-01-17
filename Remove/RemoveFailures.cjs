const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const { stringify } = require('csv-stringify/sync');
const { getPool } = require('../DB/db');


const ERRORS_DIR = path.join(__dirname, '..', 'Errors');
const DATA_DIR = path.join(__dirname, '..', 'Data');

const LOG_FILE = 'log_ProductUpload.csv';
const PRODUCTS_FILE = path.join(DATA_DIR, 'product_for_upload.csv');
const OUTPUT_FILE = path.join(DATA_DIR, 'Products_Cleanup.csv');
const SHOPIFY_PRODUCTS_FILE = path.join(DATA_DIR, 'Shopify_Products.csv');

function readFailedTitles() {
    return new Promise((resolve, reject) => {
        const failedAddTitles = [];
        const failedDeleteTitles = [];

        fs.createReadStream(path.join(ERRORS_DIR, LOG_FILE))
            .pipe(csv())
            .on('data', row => {
                if (!row.product || !row.message) return;

                const msg = row.message.toLowerCase();                // Add failures
                if (
                    msg.includes('error adding variants') ||
                    msg.includes('error creating product') ||
                    msg.includes('error adding images to the product')
                ) {
                    failedAddTitles.push(row.product.trim());
                }

                // Delete failures
                if (
                    msg.includes('error deleting product') ||
                    msg.includes('error deleting variants')
                ) {
                    failedDeleteTitles.push(row.product.trim());
                }
            })
            .on('end', () => resolve({ failedAddTitles, failedDeleteTitles }))
            .on('error', reject);
    });
}


async function generateCleanupCSV(titlesToRemove, titlesToAdd) {
    try {
        const rows = [];
        fs.createReadStream(PRODUCTS_FILE)
            .pipe(csv())
            .on('data', row => {
                if (!row.Action) return;

                // Swap action if title matches
                if (titlesToRemove.includes(row.Title)) {
                    row.Action = row.Action.toLowerCase() === 'add' ? 'Remove' : row.Action;
                }
                if (titlesToAdd.includes(row.Title)) {
                    row.Action = row.Action.toLowerCase() === 'remove' ? 'Add' : row.Action;
                }

                // Include only rows that matched the logs
                if (titlesToRemove.includes(row.Title) || titlesToAdd.includes(row.Title)) {
                    rows.push(row);
                    
                }
            })
            .on('end', () => {
                const csvOutput = stringify(rows, { header: true });
                fs.writeFileSync(OUTPUT_FILE, csvOutput);
                //console.log(`Products cleanup CSV generated at: ${OUTPUT_FILE}`);
            })
            .on('error', err => {
                console.error('Error reading products file:', err.message);
            });
    } catch (err) {
        console.error('Error generating cleanup CSV:', err.message);
    }
}


async function insertShopifyProducts(excludedTitles) {
    const pool = await getPool();
    const insertPromises = [];

    const excludedSet = new Set(
        excludedTitles.map(t => t.trim().toLowerCase())
    );

    try {
        await pool.request().query('DELETE FROM CurrentShopifyProducts');

        return new Promise((resolve, reject) => {
            fs.createReadStream(SHOPIFY_PRODUCTS_FILE)
                .pipe(csv())
                .on('data', row => {
                    if (!row.Title) return;

                    const title = row.Title.trim().toLowerCase();

                    // ✅ correct exclusion
                    if (excludedSet.has(title)) return;

                    const request = pool.request();
                    const columns = [];
                    const parameters = [];

                    Object.entries(row).forEach(([key, value], index) => {
                        const paramName = `p${index}`;
                        columns.push(`[${key}]`);
                        parameters.push(`@${paramName}`);
                        request.input(paramName, value ?? null);
                    });

                    insertPromises.push(
                        request.query(`
                            INSERT INTO CurrentShopifyProducts (${columns.join(',')})
                            VALUES (${parameters.join(',')})
                        `).catch(err => {
                            console.error('Insert failed:', err.message);
                        })
                    );
                })
                .on('end', async () => {
                    try {
                        await Promise.all(insertPromises);
                        await pool.close();
                        resolve();
                    } catch (err) {
                        await pool.close();
                        reject(err);
                    }
                })
                .on('error', async err => {
                    await pool.close();
                    reject(err);
                });
        });
    } catch (err) {
        await pool.close();
        throw err;
    }
}



(async () => {
    try {
        const { failedAddTitles, failedDeleteTitles } = await readFailedTitles();
        
        // Generate the cleanup CSV (for review / corrections)
        await generateCleanupCSV(failedAddTitles, failedDeleteTitles);

        // Insert remaining products, excluding failed adds
        await insertShopifyProducts(failedAddTitles);

    } catch (err) {
        console.error('Error during process:', err);
    }
})();
