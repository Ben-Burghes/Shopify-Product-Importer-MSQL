# Upload and Synchronization Scripts

This directory contains the core scripts responsible for comparing data and synchronizing products and their metafields with Shopify.

## Scripts

### `Compare.cjs`

This script is the first step in the synchronization process. It reads the `Shopify_Products.csv` (the source of truth from the database) and `Current_Shopify_Products.csv` (the snapshot of products currently in Shopify) from the `Data/` directory.

It then compares these two files to identify the differences and determine the necessary actions. The output is two CSV files in the `Data/` directory:

-   `product_for_upload.csv`: Contains the products and variants that need to be added, updated, or removed in Shopify. Each row has an `Action` column (`Add`, `Update`, or `Remove`).
-   `metafield_for_upload.csv`: Contains the product metafields that need to be updated.

### `ProductSync.cjs`

This script processes the `product_for_upload.csv` file. It reads the file and performs the following actions using the Shopify GraphQL API:

-   **Add**: Creates new products or adds variants to existing products.
-   **Update**: Updates existing products and their variants with new data.
-   **Remove**: Deletes products or variants from Shopify.

Any errors that occur during the process are logged to `log_ProductUpload.csv` in the `Errors/` directory.

### `MetafIeldSync.cjs`

This script processes the `metafield_for_upload.csv` file. It reads the file and updates the metafields for the specified product variants in Shopify.

The script first checks if the metafield definitions exist in Shopify and creates them if they don't. Then, it uploads the metafield values for each variant.

Any errors that occur during the process are logged to `upload_metafields_log.csv` in the `Errors/` directory.
