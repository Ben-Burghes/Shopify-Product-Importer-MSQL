
const fs = require('fs');
const path = require('path');
const os = require('os');
const csv = require('csv-parser');
const axios = require('axios');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');

// Shopify configuration constants
const SHOPIFY_URL = process.env.SHOPIFY_URL
const SHOPIFY_ACCESS_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN
const DATA_DIR = path.join(__dirname, '..', 'Data');
const ERRORS_DIR = path.join(__dirname, '..', 'Errors');

// files
const fileName = 'metafield_for_upload.csv';
const localFilePath = path.join(DATA_DIR, fileName);

const logFileName = 'upload_metafields_log.csv';
const logFilePath = path.join(ERRORS_DIR, logFileName);
// Metafield type mapping


function cleanColumnName(columnName) {
    return columnName.replace(/^\uFEFF/, '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
}


// Process the CSV file
async function processCSV(filePath) {
    const results = [];
    return new Promise((resolve, reject) => {

        fs.createReadStream(filePath)
            .pipe(csv({
                mapHeaders: ({ header }) => cleanColumnName(header)
            }))
            .on('data', (data) => {
                results.push(data);
            })
            .on('end', () => {
                resolve(results);
            })
            .on('error', (error) => {
                console.error('Error processing CSV file:', error);
                reject(error);
            });
    });
}

async function logToFile(logData) {
    try {
        const logEntries = logData.map(entry => ({
            SKU: entry.sku ?? '',
            Status: entry.status ?? '',
            Response: entry.response ?? entry.error ?? ''
        }));

        const csvContent = stringify(logEntries, { header: true });
        fs.writeFileSync(logFilePath, csvContent, 'utf8');

        return {
            success: true,
            data: { rowsWritten: logEntries.length }
        };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            context: { function: 'logToFile' }
        };
    }
}


async function getAllMetafieldDefinitions(ownerType = 'PRODUCTVARIANT') {
    const query = `
        query getAllMetafieldDefinitions {
            metafieldDefinitions(first: 250, ownerType: ${ownerType}) {
                edges {
                    node {
                        id
                        name
                        namespace
                        key
                        type { name }
                    }
                }
            }
        }
    `;

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN,
                },
            }
        );

        const edges = response.data?.data?.metafieldDefinitions?.edges;

        if (!edges) {
            return {
                success: false,
                error: 'Invalid Shopify response structure',
                context: { ownerType, response: response.data }
            };
        }

        return {
            success: true,
            data: edges.map(e => e.node)
        };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            context: {
                ownerType,
                response: error.response?.data
            }
        };
    }
}


// ---------------------------------------------
// Create a new metafield definition
// ---------------------------------------------
async function createMetafieldDefinition(namespace, key, name, type, ownerType = 'PRODUCTVARIANT') {
    const mutation = `
        mutation metafieldDefinitionCreate($definition: MetafieldDefinitionInput!) {
            metafieldDefinitionCreate(definition: $definition) {
                createdDefinition {
                    id
                    name
                    namespace
                    key
                    type { name }
                }
                userErrors {
                    field
                    message
                }
            }
        }
    `;

    const variables = {
        definition: { name, namespace, key, type, ownerType }
    };

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query: mutation, variables },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN,
                },
            }
        );

        const result = response.data?.data?.metafieldDefinitionCreate;

        if (!result) {
            return {
                success: false,
                error: 'Invalid Shopify mutation response',
                context: { namespace, key, response: response.data }
            };
        }

        if (result.userErrors?.length) {
            return {
                success: false,
                error: result.userErrors.map(e => e.message).join(', '),
                context: { namespace, key }
            };
        }

        return {
            success: true,
            data: result.createdDefinition
        };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            context: {
                namespace,
                key,
                response: error.response?.data
            }
        };
    }
}


// Upload metafields to Shopify
async function uploadMetafields(variantId, metafields, sku, logData) {
    const mutation = `
        mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
            metafieldsSet(metafields: $metafields) {
                metafields {
                    id
                    namespace
                    key
                    value
                    type
                }
                userErrors {
                    field
                    message
                }
            }
        }
    `;
    const formatMetafieldValue = (value) => {
        if (typeof value === 'number') {
            if (Number.isInteger(value)) {
                return value.toString();
            }

            const rounded = Number(value.toFixed(2));

            return Number.isInteger(rounded)
                ? rounded.toString()
                : rounded.toFixed(2);
        }

        if (typeof value === 'string' && !isNaN(value) && value.includes('.')) {
            const num = Number(value);

            if (Number.isInteger(num)) {
                return num.toString();
            }

            const rounded = Number(num.toFixed(2));

            return Number.isInteger(rounded)
                ? rounded.toString()
                : rounded.toFixed(2);
        }

        return value.toString();
    };

    const metafieldData = {
        metafields: metafields.map(metafield => ({
            ownerId: variantId,
            namespace: metafield.namespace,
            key: metafield.key,
            value: formatMetafieldValue(metafield.value),
            type: metafield.type
        }))
    };


    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query: mutation, variables: metafieldData },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN
                }
            }
        );

        if (response.data.errors) {
            const errorMessage = JSON.stringify(response.data.errors);

            logData.push({
                sku,
                status: 'fail',
                response: errorMessage
            });

            return {
                success: false,
                error: errorMessage,
                context: { sku, variantId }
            };
        }

        return {
            success: true,
            data: response.data.data.metafieldsSet.metafields
        };

    } catch (error) {
        const errorMessage = error.response?.data || error.message;

        logData.push({
            sku,
            status: 'fail',
            response: errorMessage
        });

        return {
            success: false,
            error: error.message,
            context: {
                sku,
                variantId,
                response: error.response?.data
            }
        };
    }
}

// Get variant ID by SKU
async function getVariantIDBySKU(sku) {
    const query = `
        query GetVariantIdBySku {
            productVariants(first: 1, query: "sku:${sku}") {
                edges {
                    node {
                        id
                    }
                }
            }
        }
    `;

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN,
                },
            }
        );

        const data = response.data;

        if (data.errors) {
            return {
                success: false,
                error: JSON.stringify(data.errors),
                context: { sku }
            };
        }

        const variant = data.data?.productVariants?.edges[0]?.node;

        if (!variant) {
            return {
                success: false,
                error: 'Variant not found',
                context: { sku }
            };
        }

        return {
            success: true,
            data: variant.id
        };

    } catch (error) {
        return {
            success: false,
            error: error.message,
            context: {
                sku,
                response: error.response?.data
            }
        };
    }
}


// Group rows by a key
function groupBy(array, key) {
    return array.reduce((result, currentValue) => {
        (result[currentValue[key]] = result[currentValue[key]] || []).push(currentValue);
        return result;
    }, {});
}


// Main function
async function main() {
    const ownerType = "PRODUCTVARIANT";
    const logData = [];

    // Step 1: Collect all metafields from the CSV
    const csvRows = await processCSV(localFilePath);
    const productGroups = groupBy(csvRows, "Handle");

    const allKeys = new Set();
    for (const rows of Object.values(productGroups)) {
        for (const row of rows) {
            Object.keys(row)
                .filter(k => k !== "Handle" && k !== "Variant SKU" && row[k])
                .forEach(k => allKeys.add(k));
        }
    }

    const definitions = Array.from(allKeys).map(key => ({
        namespace: "custom",
        key,
        name: key,
        type: "single_line_text_field",
    }));

    // Step 2: Fetch existing metafield definitions
    const existingDefsResult = await getAllMetafieldDefinitions(ownerType);

    if (!existingDefsResult.success) {
        logData.push({
            sku: "N/A",
            status: "fail",
            response: existingDefsResult.error
        });

        await logToFile(logData);
        return;
    }

    const existingDefs = existingDefsResult.data;

    // Step 3: Find missing definitions
    const missingDefs = definitions.filter(
        def => !existingDefs.some(
            d => d.namespace === def.namespace && d.key === def.key
        )
    );

    // Step 4: Create missing definitions
    if (missingDefs.length > 0) {
        const chunkSize = 25;

        for (let i = 0; i < missingDefs.length; i += chunkSize) {
            const batch = missingDefs.slice(i, i + chunkSize);

            const results = await Promise.all(
                batch.map(def =>
                    createMetafieldDefinition(
                        def.namespace,
                        def.key,
                        def.name,
                        def.type,
                        ownerType
                    )
                )
            );

            results.forEach((result, idx) => {
                if (!result.success) {
                    const def = batch[idx];
                    logData.push({
                        sku: "N/A",
                        status: "definition_creation_failed",
                        response: result.error,
                        namespace: def.namespace,
                        key: def.key
                    });
                }
            });

            await new Promise(res => setTimeout(res, 500));
        }

        const definitionFailures = logData.filter(
            l => l.status === "definition_creation_failed"
        );

        if (definitionFailures.length > 0) {
            await logToFile(logData);
            return;
        }
    }

    // Step 5: Upload metafields per variant
    for (const rows of Object.values(productGroups)) {
        for (const row of rows) {
            const sku = row["Variant SKU"];

            const variantResult = await getVariantIDBySKU(sku);

            if (!variantResult.success) {
                logData.push({
                    sku,
                    status: "fail",
                    response: variantResult.error
                });
                continue;
            }

            const variantId = variantResult.data;

            const metafields = Object.keys(row)
                .filter(k => k !== "Handle" && k !== "Variant SKU" && row[k])
                .map(k => ({
                    namespace: "custom",
                    key: k,
                    value: row[k].toString(),
                    type: "single_line_text_field",
                }));

            const chunkSize = 25;
            for (let i = 0; i < metafields.length; i += chunkSize) {
                const chunk = metafields.slice(i, i + chunkSize);

                const uploadResult = await uploadMetafields(
                    variantId,
                    chunk,
                    sku,
                    logData
                );

                if (!uploadResult.success) {
                    // uploadMetafields already pushed to logData
                    break;
                }
            }
        }
    }

    // Step 6: Write log file once
    if (logData.length > 0) {
        await logToFile(logData);
    }
}


main().catch(error => {
    console.error('Error during execution:', error);
});