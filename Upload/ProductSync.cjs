
const fs = require('fs');
const path = require('path');
const os = require('os');
const csv = require('csv-parser');
const axios = require('axios');
const { stringify } = require('csv-stringify/sync');
const DATA_DIR = path.join(__dirname, '..', 'data');
const ERRORS_DIR = path.join(__dirname, '..', 'Errors');
const file =  'product_for_upload.csv'
const localFilePath = path.join(DATA_DIR, file);
const Logfile = 'log_ProductUpload.csv';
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
async function deleteVariants(productId, variantsIds) {
    const mutation = `
        mutation productVariantsBulkDelete($productId: ID!, $variantsIds: [ID!]!) {
            productVariantsBulkDelete(productId: $productId, variantsIds: $variantsIds) {
                userErrors {
                    field
                    message
                }
            }
        }
    `;

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query: mutation, variables: { productId, variantsIds } },
            { headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN } }
        );
        //console.log('Raw API Response:', JSON.stringify(response.data, null, 2));
        const result = response.data;

        if (!result || !result.data || !result.data.productVariantsBulkDelete) {
            throw new Error('Invalid response structure from Shopify API');
        }

        const userErrors = result.data.productVariantsBulkDelete.userErrors;
        if (userErrors && userErrors.length > 0) {
            const errorMessages = userErrors.map(err => `${err.field}: ${err.message}`).join(', ');
            throw new Error(`Shopify API errors: ${errorMessages}`);
        }

        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}
async function deleteMediaBySku(productId, sku) {
    const getProductMediaQuery = `
        query getProductMedia($productId: ID!) {
            product(id: $productId) {
                media(first: 100) {
                    edges {
                        node {
                            id
                            ... on MediaImage {
                                image {
                                    src
                                }
                            }
                        }
                    }
                }
            }
        }
    `;

    const deleteMediaMutation = `
        mutation productDeleteMedia($productId: ID!, $mediaIds: [ID!]!) {
            productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
                deletedMediaIds
                userErrors {
                    field
                    message
                }
            }
        }
    `;

    try {
        // Step 1: Fetch all media for the product
        const mediaResponse = await axios.post(
            SHOPIFY_URL,
            {
                query: getProductMediaQuery,
                variables: { productId },
            },
            {
                headers: {
                    "Content-Type": "application/json",
                    "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
                },
            }
        );

        const mediaResult = mediaResponse.data;
        if (!mediaResult.data || !mediaResult.data.product || !mediaResult.data.product.media) {
            throw new Error("No media found for the product.");
        }

        // Step 2: Filter media containing the SKU in the URL
        const mediaToDelete = mediaResult.data.product.media.edges.filter((mediaEdge) =>
            mediaEdge.node.image?.src.includes(sku) // Match by SKU in the image URL
        );

        if (mediaToDelete.length === 0) {
            return { success: true, message: `No images found containing SKU: ${sku}` };
        }

        // Collect IDs of media to delete
        const mediaIdsToDelete = mediaToDelete.map((mediaEdge) => mediaEdge.node.id);

        // Step 3: Delete the media using productDeleteMedia
        const deleteResponse = await axios.post(
            SHOPIFY_URL,
            {
                query: deleteMediaMutation,
                variables: { productId, mediaIds: mediaIdsToDelete },
            },
            {
                headers: {
                    "Content-Type": "application/json",
                    "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
                },
            }
        );

        const deleteResult = deleteResponse.data;
        if (deleteResult.data.productDeleteMedia.userErrors.length > 0) {
            throw new Error(
                deleteResult.data.productDeleteMedia.userErrors
                    .map((err) => `${err.field}: ${err.message}`)
                    .join(", ")
            );
        }

        return {
            success: true,
            deletedMediaIds: deleteResult.data.productDeleteMedia.deletedMediaIds,
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}
async function deleteProductAsync(productId, variantsIds) {
    const mutation = `
        mutation productDeleteAsync($productId: ID!) {
            productDeleteAsync(productId: $productId) {
                userErrors {
                    field
                    message
                }
            }
        }
    `;

    try {
        const response = await axios.post(
            SHOPIFY_URL,
            { query: mutation, variables: { productId } },
            { headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': SHOPIFY_ACCESS_TOKEN } }
        );
        //console.log('Raw API Response:', JSON.stringify(response.data, null, 2));
        const result = response.data;

        if (!result || !result.data || !result.data.productDeleteAsync) {
            throw new Error('Invalid response structure from Shopify API');
        }
        
        const userErrors = result.data.productDeleteAsync.userErrors;
        if (userErrors && userErrors.length > 0) {
            const errorMessages = userErrors.map(err => `${err.field}: ${err.message}`).join(', ');
            throw new Error(`Shopify API errors: ${errorMessages}`);
        }


        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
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


async function updateProductAndVariants(productId, productInfo, productData, variantUpdates) {
  // 1) PRODUCT-LEVEL MUTATION (2025-10 style)
  const productUpdateMutation = `
    mutation UpdateProduct($product: ProductUpdateInput!) {
      productUpdate(product: $product) {
        product {
          id
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  // 2) VARIANT-LEVEL BULK MUTATION (replaces productVariantUpdate)
  const variantUpdateMutation = `
    mutation UpdateProductVariants(
      $productId: ID!,
      $variants: [ProductVariantsBulkInput!]!,
      $media: [CreateMediaInput!],
      $allowPartialUpdates: Boolean
    ) {
      productVariantsBulkUpdate(
        productId: $productId,
        variants: $variants,
        media: $media,
        allowPartialUpdates: $allowPartialUpdates
      ) {
        productVariants {
          id
          sku
          media(first: 100) {
            nodes {
              id
              alt
              mediaContentType
            }
          }
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  // -----------------------------
  // PRODUCT-LEVEL INPUT
  // -----------------------------
  const productInput = {
    id: productId,
  };

  // Keep all the product fields you were using, but aligned to ProductUpdateInput
  // https://shopify.dev/docs/api/admin-graphql/latest/input-objects/ProductUpdateInput
  if (productData["Vendor"]) {
    productInput.vendor = productData["Vendor"];
  }

  if (productData["Tags"]) {
    // ProductUpdateInput.tags expects [String!]
    productInput.tags = productData["Tags"]
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }

  if (productData["Type"]) {
    productInput.productType = productData["Type"];
  }

  if (productData["Body (HTML)"]) {
    // ProductUpdateInput uses descriptionHtml
    productInput.descriptionHtml = productData["Body (HTML)"];
  }

  if (productData["Status"]) {
    productInput.status = productData["Status"].toUpperCase();
  }

  // Option names from CSV (used for variant optionValues, not product options)
  const optionNames = [
    productData["Option1 Name"] || null,
    productData["Option2 Name"] || null,
    productData["Option3 Name"] || null,
  ];

  try {
    // -----------------------------
    // 1) UPDATE PRODUCT (if needed)
    // -----------------------------
    if (Object.keys(productInput).length > 1) {
      const productResponse = await axios.post(
        SHOPIFY_URL,
        {
          query: productUpdateMutation,
          variables: { product: productInput },
        },
        {
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
          },
        }
      );

      const productResult = productResponse.data;

      if (productResult.errors && productResult.errors.length) {
        throw new Error(
          productResult.errors.map((e) => e.message).join(" | ")
        );
      }

      const pErrors = productResult.data?.productUpdate?.userErrors || [];
      if (pErrors.length) {
        throw new Error(
          pErrors
            .map((e) => `${(e.field || []).join(".")}: ${e.message}`)
            .join(" | ")
        );
      }
    } else {
      console.log("No product-level updates to perform.");
    }

    // -----------------------------
    // 2) BUILD VARIANT BULK INPUT
    // -----------------------------
    const updatedVariants = [];
    const productMedia = [];

    for (const row of variantUpdates) {
      // Find existing variant by SKU from productInfo
      const variantToUpdate = productInfo.existingVariants.find(
        (v) => v.sku === row.sku
      );

      if (!variantToUpdate) {
        console.warn(
          `Variant with SKU "${row.sku}" not found for product "${productId}".`
        );
        continue;
      }

      // If a new image is provided, delete existing images that include this SKU
      if (row.image) {
        const deleteImageResult = await deleteMediaBySku(productId, row.sku);
        if (!deleteImageResult.success) {
          throw new Error(
            `Failed to delete image for SKU ${row.sku}: ${deleteImageResult.error}`
          );
        }
      }

      

      // Build optionValues from row.options + Option1/2/3 Name
      let optionValues = [];
      if (Array.isArray(row.options) && row.options.length) {
        optionValues = row.options
          .map((value, index) => {
            const optionName = optionNames[index];
            if (!value || !optionName) return null;
            return {
              name: value,
              optionName,
            };
          })
          .filter(Boolean);
      }

      // Base variant input: keep the same Shopify fields you had (id, barcode, taxable, inventoryPolicy, optionValues, mediaSrc)
      const mergedVariant = {
        id: variantToUpdate.id,
      };

      if (optionValues.length) {
        mergedVariant.optionValues = optionValues;
      }

      if (row.barcode) {
        mergedVariant.barcode = row.barcode;
      }
      if (row.price !== undefined && row.price !== null && row.price !== '') {
        const parsed = parseFloat(String(row.price).replace(',', '.'));
        if (!Number.isNaN(parsed)) {
          // Shopify expects Money scalar -> string "10.00"
          mergedVariant.price = parsed.toFixed(2);
        }
      }



      if (typeof row.taxable !== "undefined") {
        mergedVariant.taxable = row.taxable;
      }

      if (row.inventoryPolicy) {
        // inventoryPolicy is a ProductVariantInventoryPolicy enum
        mergedVariant.inventoryPolicy = row.inventoryPolicy.toUpperCase();
      }

      // Weight + SKU now live on InventoryItemInput
      // https://shopify.dev/docs/api/admin-graphql/latest/input-objects/InventoryItemInput :contentReference[oaicite:1]{index=1}
      const inventoryItemInput = {};

      // SKU: if you ever decide to change it from CSV, use inventoryItem.sku
      if (row.sku && row.sku !== variantToUpdate.sku) {
        inventoryItemInput.sku = row.sku;
      }

      if (row.cost !== undefined && row.cost !== null && row.cost !== '') {
        const parsedCost = parseFloat(String(row.cost).replace(',', '.'));
        if (!Number.isNaN(parsedCost)) {
          inventoryItemInput.cost = parsedCost.toFixed(2);
        }
      }
      // Weight: row.weight is already in kilograms in your script
      if (typeof row.weight === "number" && !Number.isNaN(row.weight)) {
        inventoryItemInput.measurement = {
          weight: {
            value: row.weight,
            unit: row.weightUnit || "KILOGRAMS",
          },
        };
      }

      // console.log(
      //   "Inventory item payload:",
      //   JSON.stringify(mergedVariant.inventoryItem, null, 2)
      // );


      if (Object.keys(inventoryItemInput).length > 0) {
        mergedVariant.inventoryItem = inventoryItemInput;
      }

      // Media: keep mediaSrc + CreateMediaInput
      if (row.image) {
        mergedVariant.mediaSrc = [row.image];
        productMedia.push({
          originalSource: row.image,
          mediaContentType: "IMAGE",
          alt: `Image for SKU: ${row.sku}`,
        });
      }

      updatedVariants.push(mergedVariant);
    }

    //console.log(updatedVariants)

    // -----------------------------
    // 3) RUN productVariantsBulkUpdate
    // -----------------------------
    if (updatedVariants.length > 0) {
      const variantResponse = await axios.post(
        SHOPIFY_URL,
        {
          query: variantUpdateMutation,
          variables: {
            allowPartialUpdates: true,
            productId,
            variants: updatedVariants,
            media: productMedia.length > 0 ? productMedia : undefined,
          },
        },
        {
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": SHOPIFY_ACCESS_TOKEN,
          },
        }
      );

      const variantResult = variantResponse.data;
      console.log(
        "Raw Variant API Response:",
        JSON.stringify(variantResult, null, 2)
      );

      if (variantResult.errors && variantResult.errors.length) {
        throw new Error(
          variantResult.errors.map((e) => e.message).join(" | ")
        );
      }

      const bulkPayload = variantResult.data?.productVariantsBulkUpdate;
      if (!bulkPayload) {
        throw new Error("Missing productVariantsBulkUpdate in the response.");
      }

      if (bulkPayload.userErrors && bulkPayload.userErrors.length > 0) {
        throw new Error(
          bulkPayload.userErrors
            .map((err) => `${(err.field || []).join(".")}: ${err.message}`)
            .join(" | ")
        );
      }
    } else {

    }

    return { success: true };
  } catch (error) {

    return { success: false, error: error?.message || String(error) };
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
        for (const key in actionsGrouped) {
            actionsGrouped[key.toLowerCase()] = actionsGrouped[key];
            delete actionsGrouped[key];
        }

        try {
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
                        continue;
                    }

                    const productId = productInfo.productId;
                    const variantIdsToRemove = actionsGrouped['remove'].map(row => {
                        const variantToRemove = productInfo.existingVariants.find(v => v.sku === row['Variant SKU']);
                        if (!variantToRemove) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Variant not found for removal`,
                                product: title,
                                error: `SKU: ${row['Variant SKU']}`,
                            });
                            return null;
                        }
                        return variantToRemove.id;
                    }).filter(Boolean);

                    if (variantIdsToRemove.length === 0) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `No variants found for removal`,
                            product: title,
                            error: `No matching SKUs in productInfo`,
                        });
                        continue;
                    }

                    let removeResult;
                    if (variantIdsToRemove.length === productInfo.existingVariants.length) {
                        if (variantIdsToRemove.length > 50) {
                            removeResult = await deleteProductAsync(productId);
                            await delay(3000);
                            
                        } else {
                            removeResult = await deleteProduct(productId);
                        }

                        if (!removeResult.success) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error deleting product`,
                                product: title,
                                error: removeResult.error,
                            });
                        }
                    } else {
                        removeResult = await deleteVariants(productId, variantIdsToRemove);
                        if (!removeResult.success) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error deleting variants`,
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
            // Handle Add Variants
            if (actionsGrouped['add']) {
                try {
                    const variantRows = actionsGrouped["add"];
                    let productId;
                    let productInfo = await getProductIDByTitle(title);
                    let strategy;

                    // ───────────────────────────────────────────────
                    //  STEP 1 — Create product if it does not exist
                    // ───────────────────────────────────────────────
                    if (!productInfo) {

                        const createResult = await createProduct(rows);
                        strategy = "REMOVE_STANDALONE_VARIANT"
                        if (!createResult.success) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Error creating product`,
                                product: title,
                                error: createResult.error,
                            });
                            return; // Stop here, cannot continue
                        }

                        productId = createResult.product.id;

                        // refresh productInfo so existingVariants is correct
                        productInfo = await getProductIDByTitle(title);

                    } else {
                        productId = productInfo.productId;
                        strategy = "PRESERVE_STANDALONE_VARIANT"
                    }

                    // ───────────────────────────────────────────────
                    //  STEP 2 — Upload ALL variant images
                    // ───────────────────────────────────────────────
                    let imagesToUpload = [];

                    for (const row of variantRows) {
                        const imgUrl = row["Variant Image"];
                        if (imgUrl) imagesToUpload.push(imgUrl);
                    }

                    // Dedupe URLs
                    imagesToUpload = [...new Set(imagesToUpload)];

                    let imageIdMap = {};

                    if (imagesToUpload.length > 0) {


                        const mediaIds = await createProductMedia(productId, imagesToUpload);

                        imagesToUpload.forEach((url, idx) => {
                            imageIdMap[url] = mediaIds[idx];
                        });

                        if(!mediaIds){
                            logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Error adding Images to the Product`,
                            product: title,
                            error: `Some issue with the API Request Result, Test function on it's own`,
                        });
                        }
                    }

                    // ───────────────────────────────────────────────
                    //  STEP 3 — Build ALL variant payloads
                    // ───────────────────────────────────────────────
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

                    // ───────────────────────────────────────────────
                    //  STEP 4 — Add ALL variants to product
                    // ───────────────────────────────────────────────
                    const addResult = await addVariantsToProduct(productId, variantPayloads,strategy);

                    if (!addResult.success) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Error adding variants`,
                            product: title,
                            error: addResult.error,
                        });
                    } else {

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

            if (actionsGrouped['update']) {
                try {
                    const productInfo = await getProductIDByTitle(title);
                    if (!productInfo) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Product not found for update`,
                            product: title,
                            error: `ProductInfo is null`,
                        });
                        continue;
                    }
                    
                    const productId = productInfo.productId;
                    const productData = actionsGrouped['update'][0];
                    const variantUpdates = actionsGrouped['update'].map(row => {
                        const variantToUpdate = productInfo.existingVariants.find(v => v.sku === row['Variant SKU']);
                        if (!variantToUpdate) {
                            logEntries.push({
                                timestamp: new Date().toISOString(),
                                message: `Variant not found for update`,
                                product: title,
                                error: `SKU: ${row['Variant SKU']}`,
                            });
                            return null;
                        }
                        return {
                          id: variantToUpdate.id,
                          sku: variantToUpdate.sku,
                          barcode: row['Variant Barcode'],
                          price: row['Variant Price'],       
                          cost: row['Cost per item'],            
                          taxable: row['Variant Taxable']?.toLowerCase() === 'true',
                          inventoryPolicy: row['Variant Inventory Policy']?.toUpperCase(),
                          weight: row['Variant Grams']
                            ? parseFloat(row['Variant Grams']) / 1000
                            : undefined,
                          weightUnit: 'KILOGRAMS',
                          options: [
                            row['Option1 Value'],
                            row['Option2 Value'],
                            row['Option3 Value'],
                          ].filter(Boolean),
                          image: row['Variant Image'],
                        };

                    }).filter(Boolean);

                    const updateResult = await updateProductAndVariants(productId, productInfo, productData, variantUpdates);
                    if (!updateResult.success) {
                        logEntries.push({
                            timestamp: new Date().toISOString(),
                            message: `Error updating product`,
                            product: title,
                            error: updateResult.error,
                        });
                    }
                } catch (error) {
                    logEntries.push({
                        timestamp: new Date().toISOString(),
                        message: `Error in update action`,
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

if (logEntries.length > 0) {
  const headers = ["timestamp", "message", "product", "error"];

  const csvRows = [
    headers.join(","), // header row
    ...logEntries.map(entry =>
      headers
        .map(h => csvEscape(entry[h]))
        .join(",")
    )
  ];

  fs.writeFileSync(logFilePath, csvRows.join("\n"), "utf8");
}

}





main().catch(console.error);
