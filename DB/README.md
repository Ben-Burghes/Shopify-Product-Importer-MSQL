# Database Scripts

This directory contains scripts for interacting with the SQL database.

## Scripts

### `db.js`

This script manages the connection to the Microsoft SQL Server database. It uses the `mssql` package and reads the database credentials from the `.env` file. It exports a `getPool` function that returns a connection pool, which is used by other scripts to query the database.

### `GenerateCSV.cjs`

This script exports product data from the database into two CSV files in the `Data/` directory:

-   `Shopify_Products.csv`: Contains the full product feed from the database. This is used as the source of truth for the synchronization process.
-   `Current_Shopify_Products.csv`: Contains a snapshot of the products currently in Shopify and the `CurrentShopifyProducts` table in the database. This is used for comparison to identify changes.

The script executes two SQL queries (`bsp_UpdateShopifyProductFeed` which refreshes the table and a select from `CurrentShopifyProducts`) and writes the results to the respective CSV files.
