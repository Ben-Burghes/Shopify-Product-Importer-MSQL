# Shopify Product Sync SQL

This Node.js application synchronizes product data between a SQL database and a Shopify store. It is designed to be run as a scheduled task or manually triggered.

## Overview

The application performs the following steps in sequence:

1.  **Generate CSV from DB**: Exports product data from the SQL database into CSV files.
2.  **Compare Feeds**: Compares the exported data with the current Shopify data to determine which products to add, update, or remove.
3.  **Sync Products**: Executes the add, update, and remove operations on Shopify products.
4.  **Handle Failures**: Reads logs of failed operations and generates a cleanup CSV.
5.  **Cleanup**: Processes the cleanup CSV to correct any failed operations.
6.  **Sync Metafields**: Synchronizes product metafields with the Shopify store.

## Getting Started

### Prerequisites

-   Node.js
-   Access to a Microsoft SQL Server database
-   A Shopify store with API access credentials

### Installation

1.  Clone the repository.
2.  Install the dependencies:
    ```bash
    npm install
    ```
3.  Create a `.env` file in the root directory by copying the `.env.example` file and fill in the required environment variables:
    -   `CLIENT_ID`: Your Shopify App's API Key.
    -   `CLIENT_SECRET`: Your Shopify App's API Secret Key.
    -   `DBUSER`: Database user
    -   `DBPASSWORD`: Database password
    -   `DBSERVER`: Database server
    -   `DBDATABASE`: Database name
    -   `SHOPIFY_URL`: Shopify store GraphQL API URL
    -   `SHOPIFY_ACCESS_TOKEN`: Shopify admin API access token. This token is generated and updated automatically when you run the application. You can leave this initially blank.
    -   `LOCATION_ID`: Shopify location ID for inventory management

### Usage

To run the entire synchronization process, use the following command:

```bash
npm start
```

This command will first automatically generate or refresh the Shopify Admin API Access Token and then execute the synchronization process.

## Project Structure

-   `trigger.cjs`: The main entry point of the application. It orchestrates the execution of all other scripts.
-   `DB/`: Contains scripts related to database operations.
    -   `db.js`: Handles the database connection.
    -   `GenerateCSV.cjs`: Exports data from the database to CSV files.
-   `Upload/`: Contains scripts for uploading and synchronizing data with Shopify.
    -   `Compare.cjs`: Compares the database export with current Shopify data.
    -   `ProductSync.cjs`: Syncs products to Shopify.
    -   `MetafIeldSync.cjs`: Syncs product metafields to Shopify.
-   `Remove/`: Contains scripts for cleaning up data and handling failures.
    -   `Cleanup.cjs`: Cleans up data based on a cleanup file.
    -   `RemoveFailures.cjs`: Identifies failed removals and adds them to the cleanup file.
-   `Data/`: Directory for storing CSV files used in the process.
-   `Errors/`: Directory for storing log files of any errors that occur.
-   `package.json`: Defines the project dependencies and scripts.
