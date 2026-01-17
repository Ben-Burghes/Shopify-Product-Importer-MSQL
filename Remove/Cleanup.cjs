
const fs = require('fs');
const path = require('path');
const os = require('os');
const csv = require('csv-parser');
const axios = require('axios');
const { stringify } = require('csv-stringify/sync');
const DATA_DIR = path.join(__dirname, '..', 'data');
const ERRORS_DIR = path.join(__dirname, '..', 'Errors');
const file =  'Products_Cleanup.csv'
const localFilePath = path.join(DATA_DIR, file);
const Logfile = 'log_cleanup.csv';
const logFilePath = path.join(ERRORS_DIR, Logfile);
const SHOPIFY_URL = process.env.SHOPIFY_URL
const SHOPIFY_ACCESS_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN
const LOCATION_ID = process.env.LOCATION_ID



function cleanColumnName(columnName) {
    return columnName.replace(/^﻿/, '').replace(/[​-‍﻿]/g, '').trim();
}

function groupBy(array, key) {
    return array.reduce((result, currentValue) => {
        (result[currentValue[key]] = result[currentValue[key]] || []).push(currentValue);
        return result;
    }, {});
}




async function processCSV(filePath) {
    const results = [];
    return new Promise((resolve, reject) => {
        fs.createReadStream(filePath)
            .pipe(csv({ mapHeaders: ({ header }) => cleanColumnName(header) }))
            .on('data', (data) => results.push(data))
            .on('end', () => resolve(results))
            .on('error', reject);
    });
}
async function getProductIDByTitle(title) {
    const query = `
        query {
            products(first: 1, query: "title:'${title}'") {
                edges {
                    node {
                        id
                        options {
                            id
                            name
                            values
                        }
                        variants(first: 100) {
                            edges {
                                node {
                                    id
                                    sku
                                    selectedOptions {
                                        name
                                        value
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    `;

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query },
            { headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN } }
        );


        const data = response.data;
        const product = data.data.products.edges[0]?.node;
        //console.log(data);
        if (product) {
            // Map the variants with their selected option values
            const variants = product.variants.edges.map(edge => ({
                id: edge.node.id,
                sku: edge.node.sku,
                selectedOptions: edge.node.selectedOptions
            }));

            // Collect options with their names, values, and IDs
            const options = product.options.map(option => ({
                id: option.id,
                name: option.name,
                values: option.values
            }));

            return { productId: product.id, existingVariants: variants, options };
        } else {
            return null;
        }
      
    } catch (error) {
        return null;
    }
}


async function createProduct(productDetailsArray) {
  const baseProductDetails = productDetailsArray[0];

  //  Build the product input
  const productInput = {
    title: baseProductDetails["Title"],
    descriptionHtml: baseProductDetails["Body (HTML)"],
    vendor: baseProductDetails["Vendor"],
    productType: baseProductDetails["Type"],
    tags: baseProductDetails["Tags"]
      ? baseProductDetails["Tags"].split(",").map((tag) => tag.trim())
      : [],
    status: baseProductDetails["Status"].toUpperCase(),
    productOptions: [], //  We'll populate this below
  };

  //  Extract and add product options (e.g. "Color", "Size", "Material")
 for (let i = 1; i <= 3; i++) {
  const optionNameKey = `Option${i} Name`;
  if (baseProductDetails[optionNameKey]) {
    // collect all non-empty values across all variants
    const allValues = productDetailsArray
      .map((row) => row[`Option${i} Value`])
      .filter(Boolean); // remove empty values

    if (allValues.length > 0) {
      // remove duplicates
      const uniqueValues = [...new Set(allValues)];
      // map to objects for Shopify
      productInput.productOptions.push({
        name: baseProductDetails[optionNameKey],
        values: uniqueValues.map((val) => ({ name: val })),
      });
    }
  }
}


  //  GraphQL mutation — "media" argument (not "files")
  const mutation = `
    mutation productCreate($input: ProductInput!, $media: [CreateMediaInput!]) {
      productCreate(input: $input, media: $media) {
        product {
          id
          title
          status
          vendor
          productType
          tags
          descriptionHtml
          options {
            id
            name
            values
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const variables = {
    input: productInput,
  };

  try {
    const response = await axios.post(
      SHOPIFY_URL,
      { query: mutation, variables },
      {
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
        },
      }
    );

    const result = response.data;
    //console.log('Raw API Response:', JSON.stringify(response.data, null, 2));
    if (result.errors) {
     
      return { success: false, error: result.errors };
    }

    const productCreateData = result.data.productCreate;

    if (
      productCreateData.userErrors &&
      productCreateData.userErrors.length > 0
    ) {
      throw new Error(
        productCreateData.userErrors
          .map((e) => `${e.field}: ${e.message}`)
          .join(", ")
      );
    }


    return { success: true, product: productCreateData.product };
  } catch (error) {

    return { success: false, error: error.message };
  }
}


async function addVariantsToProduct(productId, newVariants,strategy) {
  const mutation = `
    mutation CreateProductVariantsInBulkWithExistingMedia(
      $productId: ID!,
      $variants: [ProductVariantsBulkInput!]!,
      $strategy: ProductVariantsBulkCreateStrategy!
    ) {
      productVariantsBulkCreate(
        productId: $productId,
        variants: $variants,
        strategy: $strategy
      ) {
        product {
          id
        }
        productVariants {
          id
          title
          barcode
          media(first: 10) {
            nodes {
              id
              alt
              mediaContentType
              preview {
                status
              }
            }
          }
          inventoryItem {
            id
            sku
            tracked
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  // 🧩 Build variant input array
  const variantsInput = newVariants
    .map((variant) => {
      const optionValues = [
        variant.option1 && { name: variant.option1, optionName: variant.option1name },
        variant.option2 && { name: variant.option2, optionName: variant.option2name },
        variant.option3 && { name: variant.option3, optionName: variant.option3name },
      ].filter(Boolean);

      return {
        optionValues,
        price: variant.price ? parseFloat(variant.price) : null,
        compareAtPrice: variant.compareAtPrice
          ? parseFloat(variant.compareAtPrice)
          : null,
        barcode: variant.barcode || null,
        inventoryItem: {
          sku: variant.sku || null,
          tracked: true,
          cost: variant.cost? parseFloat(variant.cost) : null,
          measurement: {
            weight: {
              value: variant.weightvalue ? parseFloat(variant.weightvalue) : 0,
              unit: "KILOGRAMS",
            },
          },
        },
        inventoryQuantities: [
          {
            locationId: LOCATION_ID,
            availableQuantity: Number.isFinite(+variant.inventoryqty)
              ? parseInt(variant.inventoryqty, 10)
              : 0,
          },
    ],
        // ✅ Correct per API docs — associate variant image via mediaSrc
        mediaId: variant.mediaId ? variant.mediaId : undefined,
      };
    })
    .map((v) =>
      Object.fromEntries(Object.entries(v).filter(([_, val]) => val !== undefined))
    );

    // // 🧠 Debug log
    // console.log(
    //   "DEBUG: variantsInput being sent to Shopify:",
    //   JSON.stringify(variantsInput, null, 2)
    // );

  const variables = {
    productId,
    variants: variantsInput,
    strategy: strategy, //"REMOVE_STANDALONE_VARIANT", 
  };

  try {
    const response = await axios.post(
      SHOPIFY_URL,
      { query: mutation, variables },
      {
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
        },
      }
    );

    const result = response.data;

    if (result.errors) {

      return { success: false, error: result.errors };
    }

    const bulkResult = result.data.productVariantsBulkCreate;

    if (bulkResult.userErrors?.length) {

      throw new Error(
        bulkResult.userErrors.map((e) => `${e.field}: ${e.message}`).join(", ")
      );
    }

    return { success: true, variants: bulkResult.productVariants };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function createProductMedia(productId, imageUrls) {
  const mutation = `
    mutation productCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
      productCreateMedia(productId: $productId, media: $media) {
        media {
          alt
          id
          mediaContentType
          status
          preview {
            image {
              url
            }
          }
        }
        mediaUserErrors {
          field
          message
        }
      }
    }
  `;

  const mediaInputs = imageUrls.map((url) => ({
    alt: "Product image",
    mediaContentType: "IMAGE",
    originalSource: url,
  }));

  const variables = {
    productId,
    media: mediaInputs,
  };

  try {
    const response = await axios.post(
      SHOPIFY_URL,
      { query: mutation, variables },
      {
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
        },
      }
    );

    const result = response.data;

    if (result.errors) {

      return [];
    }

    const createMediaData = result.data.productCreateMedia;

    if (createMediaData.mediaUserErrors?.length) {

      throw new Error(
        createMediaData.mediaUserErrors
          .map((e) => `${e.field}: ${e.message}`)
          .join(", ")
      );
    }

    const mediaIds = createMediaData.media.map((m) => m.id);
    return mediaIds;
  } catch (error) {
    return [];
  }
}

async function deleteProduct(productId) {
    const mutation = `
        mutation productDelete($input: ProductDeleteInput!) {
            productDelete(input: $input) {
                deletedProductId
                userErrors {
                    field
                    message
                }
            }
        }
    `;

    const variables = {
        input: {
            id: productId
        }
    };

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            {
                query: mutation,
                variables: variables
            },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN
                }
            }
        );

        const result = response.data;
        //console.log(response.data);

        if (!result || !result.data || !result.data.productDelete) {
            throw new Error('Invalid response structure from Shopify API');
        }

        const userErrors = result.data.productDelete.userErrors;
        if (userErrors && userErrors.length > 0) {
            const errorMessages = userErrors.map(err => `${err.field}: ${err.message}`).join(', ');
            throw new Error(`Shopify API errors: ${errorMessages}`);
        }

        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}





function csvEscape(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}


async function main() {
    const csvRows = await processCSV(localFilePath);
    const logEntries = [];
    const groupedByProduct = groupBy(csvRows, 'Title');

    for (const [title, rows] of Object.entries(groupedByProduct)) {
        const actionsGrouped = groupBy(rows, 'Action');

        // normalize action keys
        for (const key of Object.keys(actionsGrouped)) {
            actionsGrouped[key.toLowerCase()] = actionsGrouped[key];
            if (key !== key.toLowerCase()) delete actionsGrouped[key];
        }

        try {
            // ───────────────────────────────
            // REMOVE PRODUCT
            // ───────────────────────────────
            if (actionsGrouped['remove']) {
                try {
                    const productInfo = await getProductIDByTitle(title);

                    if (!productInfo) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Product not found for removal`,
                            product: title,
                            error: `ProductInfo is null`,
                        });
                    } else {
                        const productId = productInfo.productId;
                        const removeResult = await deleteProduct(productId);

                        if (!removeResult.success) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error deleting product`,
                                product: title,
                                error: removeResult.error,
                            });
                        }
                    }
                } catch (error) {
                    logEntries.push({
                        timestamp: new Date().toISOString(),
                        message: `Error in remove action`,
                        product: title,
                        error: error.message,
                    });
                }
            }

            // ───────────────────────────────
            // ADD VARIANTS
            // ───────────────────────────────
            if (actionsGrouped['add']) {
                try {
                    const variantRows = actionsGrouped['add'];
                    let productId;
                    let productInfo = await getProductIDByTitle(title);
                    let strategy;

                    // STEP 1 — create product if missing
                    if (!productInfo) {
                        const createResult = await createProduct(rows);
                        strategy = "REMOVE_STANDALONE_VARIANT";

                        if (!createResult.success) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error creating product`,
                                product: title,
                                error: createResult.error,
                            });
                            continue;
                        }

                        productId = createResult.product.id;
                        productInfo = await getProductIDByTitle(title);
                    } else {
                        productId = productInfo.productId;
                        strategy = "PRESERVE_STANDALONE_VARIANT";
                    }

                    // STEP 2 — upload images
                    let imagesToUpload = [];

                    for (const row of variantRows) {
                        const imgUrl = row["Variant Image"];
                        if (imgUrl) imagesToUpload.push(imgUrl);
                    }

                    imagesToUpload = [...new Set(imagesToUpload)];
                    let imageIdMap = {};

                    if (imagesToUpload.length > 0) {
                        const mediaIds = await createProductMedia(productId, imagesToUpload);

                        if (!mediaIds) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error adding Images to the Product`,
                                product: title,
                                error: `Media API returned no IDs`,
                            });
                        } else {
                            imagesToUpload.forEach((url, idx) => {
                                imageIdMap[url] = mediaIds[idx];
                            });
                        }
                    }

                    // STEP 3 — build variants
                    const variantPayloads = variantRows.map(row => ({
                        sku: row["Variant SKU"],
                        barcode: row["Variant Barcode"],
                        taxable: row["Variant Taxable"]?.toLowerCase() === "true",
                        weightvalue: row["Variant Grams"],
                        inventoryPolicy: row["Variant Inventory Policy"],
                        option1: row["Option1 Value"],
                        option2: row["Option2 Value"],
                        option3: row["Option3 Value"],
                        option1name: row["Option1 Name"],
                        option2name: row["Option2 Name"],
                        option3name: row["Option3 Name"],
                        price: row["Variant Price"],
                        cost: row["Cost per item"],
                        inventoryqty: row["Variant Inventory Qty"],
                        mediaId: imageIdMap[row["Variant Image"]] || undefined,
                    }));

                    // STEP 4 — add variants
                    const addResult = await addVariantsToProduct(
                        productId,
                        variantPayloads,
                        strategy
                    );

                    if (!addResult.success) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Error adding variants`,
                            product: title,
                            error: addResult.error,
                        });
                    }

                } catch (error) {
                    logEntries.push({
                        timestamp: new Date().toISOString(),
                        message: `Error in add action`,
                        product: title,
                        error: error.message,
                    });
                }
            }

        } catch (error) {
            logEntries.push({
                timestamp: new Date().toISOString(),
                message: `Error processing product`,
                product: title,
                error: error.message,
            });
        }
    }

    // ───────────────────────────────
    // WRITE LOG FILE
    // ───────────────────────────────
    if (logEntries.length > 0) {
        const headers = ["timestamp", "message", "product", "error"];

        const csvRowsOut = [
            headers.join(","),
            ...logEntries.map(entry =>
                headers.map(h => csvEscape(entry[h])).join(",")
            )
        ];

        fs.writeFileSync(logFilePath, csvRowsOut.join("\n"), "utf8");
    }
}





main().catch(console.error);
