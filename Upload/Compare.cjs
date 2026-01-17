
const csv = require('csv-parser');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const fs = require('fs');
const path = require('path');
const { getPool } = require('../DB/db');
const DATA_DIR = path.join(__dirname, '..', 'Data');  // Data Path

async function processCSV(filePath) {
    const results = [];
    return new Promise((resolve, reject) => {
        fs.createReadStream(filePath)
            .pipe(csv())
            .on('data', (data) => results.push(data))
            .on('end', () => resolve(results))
            .on('error', reject);
    });
}

function compareCSV(plytixFeed, masterFeed) {
    const combined = [];
    const plytixMap = new Map();

    // Create a map for the plytix feed using 'Variant SKU' as the key
    plytixFeed.forEach(row => {
        plytixMap.set(row['Variant SKU'], row);
    });

    // Compare master_feed with plytix_feed
    masterFeed.forEach(masterRow => {
        const plytixRow = plytixMap.get(masterRow['Variant SKU']);
        
        if (!plytixRow) {
            // SKU exists in the master file but not in the plytix feed (product to be removed)
            combined.push({
                ...masterRow,
                Action: 'Remove'
            });
        } else {
            // Check if the number of option names does not match
            const masterOptions = ['Option1 Name', 'Option2 Name', 'Option3 Name'].filter(option => masterRow[option]);
            const plytixOptions = ['Option1 Name', 'Option2 Name', 'Option3 Name'].filter(option => plytixRow[option]);

            if (masterOptions.length !== plytixOptions.length) {
                // Number of option names does not match, mark for removal and creation
                combined.push({
                    ...masterRow,
                    Action: 'Remove'
                });
                combined.push({
                    ...plytixRow,
                    Action: 'Add'
                });
            } else if (plytixRow['Handle'] !== masterRow['Handle']) {
                // SKU exists in both feeds but with a different handle (remove old, add new)
                combined.push({
                    ...masterRow,
                    Action: 'Remove'
                });
                combined.push({
                    ...plytixRow,
                    Action: 'Add'
                });
            } else {
                // Keep specific fields, including options
                const modifiedRow = {
                    'Variant SKU': plytixRow['Variant SKU'],
                    'Handle': plytixRow['Handle'] || '',
                    'Title': plytixRow['Title'] || '',
                    'Option1 Name': plytixRow['Option1 Name'] || '',
                    'Option1 Value': plytixRow['Option1 Value'] || '',
                    'Option2 Name': plytixRow['Option2 Name'] || '',
                    'Option2 Value': plytixRow['Option2 Value'] || '',
                    'Option3 Name': plytixRow['Option3 Name'] || '',
                    'Option3 Value': plytixRow['Option3 Value'] || '',
                    'Variant Inventory Qty': plytixRow['Variant Inventory Qty'] || '',
                    Action: 'Update'
                };
                let modified = false;

                // Check for changes in Option Names and Values
                ['Option1 Name', 'Option2 Name', 'Option3 Name', 'Option1 Value', 'Option2 Value', 'Option3 Value'].forEach(optionField => {
                    if (plytixRow[optionField] !== masterRow[optionField]) {
                        // If the value is different, update it
                        //modifiedRow[optionField] = plytixRow[optionField];
                        //modified = true;
                    combined.push({
                    ...masterRow,
                    Action: 'Remove'
                    });
                    combined.push({
                    ...plytixRow,
                    Action: 'Add'
                    });
                    }
                });

                // Check for modifications in other fields
                Object.keys(plytixRow).forEach(key => {
                    if (![
                        'Variant SKU',
                        'Handle',
                        'Title',
                        'Option1 Name',
                        'Option1 Value',
                        'Option2 Name',
                        'Option2 Value',
                        'Option3 Name',
                        'Option3 Value'
                    ].includes(key)) {
                        if (plytixRow[key] !== masterRow[key]) {
                            // If the value is different, keep it
                            modifiedRow[key] = plytixRow[key];
                            modified = true;
                        } else {
                            // If the value is the same, make it an empty string
                            modifiedRow[key] = '';
                        }
                    }
                });

                if (modified) {
                    // Only add the row if there is any modification
                    combined.push(modifiedRow);
                }
            }
        }
    });

    // Identify new products in plytix_feed that are not in the master_feed
    plytixFeed.forEach(plytixRow => {
        const matchingMasterRows = masterFeed.filter(masterRow => masterRow['Handle'] === plytixRow['Handle']);

        if (!matchingMasterRows.length) {
            // New product to be created
            combined.push({
                ...plytixRow,
                Action: 'Add'
            });
        } else {
            // There is a matching product, but check for new variants
            const existingVariant = matchingMasterRows.find(masterRow => masterRow['Variant SKU'] === plytixRow['Variant SKU']);
            if (!existingVariant) {
                // New variant with the same handle but a different SKU
                combined.push({
                    ...plytixRow,
                    Action: 'Add'
                });
            }
        }
    });

    // Remove duplicate rows from combined
    return removeDuplicates(combined);
}

// Function to remove duplicate rows from the array based on 'Handle', 'Variant SKU', and 'Action'
function removeDuplicates(data) {
    const uniqueRows = new Map();

    data.forEach(row => {
        const uniqueKey = `${row['Handle']}_${row['Variant SKU']}_${row['Action']}`;
        if (!uniqueRows.has(uniqueKey)) {
            uniqueRows.set(uniqueKey, row);
        }
    });

    return Array.from(uniqueRows.values());
}


// Function to sort data by 'Handle'
function sortByHandle(data) {
    return data.sort((a, b) => {
        const handleA = a['Handle']?.toLowerCase() || '';
        const handleB = b['Handle']?.toLowerCase() || '';
        if (handleA < handleB) return -1;
        if (handleA > handleB) return 1;
        return 0;
    });
}

function filterColumns(combinedData, columnList, requiredNonEmptyColumns) {
    return combinedData
        .map(row => {
            const filteredRow = {};
            
            // Include only the columns from columnList
            columnList.forEach(column => {
                if (row.hasOwnProperty(column)) {
                    filteredRow[column] = row[column]?.toString().trim() || ''; // Ensure values are strings
                }
            });

            // Check if the row contains non-empty values outside required fields
            const hasNonRequiredValues = columnList
                .filter(column => !requiredNonEmptyColumns.includes(column))
                .some(column => filteredRow[column] && filteredRow[column] !== '');

            // Exclude rows with only required fields filled
            if (!hasNonRequiredValues) {
                return null;
            }

            return filteredRow;
        })
        .filter(Boolean); // Remove null rows
}

async function getMetafieldColumns() {
    const pool = await getPool();

    const result = await pool.request().query(`
        SELECT COLUMN_NAME
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = 'dbo'
          AND TABLE_NAME = 'ShopifyProductFeed'
          AND ORDINAL_POSITION >
              (
                SELECT ORDINAL_POSITION
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = 'dbo'
                  AND TABLE_NAME = 'ShopifyProductFeed'
                  AND COLUMN_NAME = 'Status'
              )
        ORDER BY ORDINAL_POSITION
    `);

        return [
  ...result.recordset.map(r => r.COLUMN_NAME),
  'Variant SKU',
  'Handle'
];
}

async function getProductColumns() {
    const pool = await getPool();

    const result = await pool.request().query(`
        SELECT COLUMN_NAME
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = 'dbo'
          AND TABLE_NAME = 'ShopifyProductFeed'
          AND ORDINAL_POSITION <=
              (
                SELECT ORDINAL_POSITION
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = 'dbo'
                  AND TABLE_NAME = 'ShopifyProductFeed'
                  AND COLUMN_NAME = 'Status'
              )
        ORDER BY ORDINAL_POSITION
    `);
    if (pool) {
        await pool.close();
    }    
    return [
  ...result.recordset.map(r => r.COLUMN_NAME),
  'Action'
];

}


const metafieldColumnsRequired = [
    "Variant SKU",
    "Handle",
    "Title"];
const productColumnsRequired = [
    "Variant SKU",
    "Handle",
    "Title",
    "Option1 Name",
    "Option1 Value",
    "Option2 Name",
    "Option2 Value",
    "Option3 Name",
    "Option3 Value",
    "Action"];

async function main() {


    const localPlytixFeed = path.join(DATA_DIR, 'Shopify_Products.csv');
    const localMasterPlytixFeed = path.join(DATA_DIR, 'Current_Shopify_Products.csv');
    const localProductCSV = path.join(DATA_DIR, 'product_for_upload.csv');
    const localMetafieldCSV = path.join(DATA_DIR, 'metafield_for_upload.csv');


    try {
        // Process the CSV files
        const plytixFeed = await processCSV(localPlytixFeed);
        const masterFeed = await processCSV(localMasterPlytixFeed);

        // Compare and find differences
        const combinedData = compareCSV(plytixFeed, masterFeed);
        

        const metafieldColumns = await getMetafieldColumns();
        const productColumns = await getProductColumns();
        const metafieldData = filterColumns(combinedData,metafieldColumns,metafieldColumnsRequired);
        const productData = filterColumns(combinedData,productColumns,productColumnsRequired);
      
        // Sort combined data by 'Handle'
        const sortedMetafieldData = sortByHandle(metafieldData);
        const sortedProductData = sortByHandle(productData);
        
        // Create a new CSV for combined data
        if (sortedMetafieldData.length > 0) {
            const csvMetafieldContent = stringify(sortedMetafieldData, { header: true });
            fs.writeFileSync(localMetafieldCSV, csvMetafieldContent);

        } 
        if (sortedProductData.length > 0) {
            const csvProductContent = stringify(sortedProductData, { header: true });
            fs.writeFileSync(localProductCSV, csvProductContent);

        } 
        
    } catch (err) {
        console.error('Error:', err);
    } 
}

main().catch(console.error);