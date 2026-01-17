const { spawn } = require('child_process');

function runScript(scriptPath) {
    return new Promise((resolve, reject) => {
        const child = spawn(
            process.execPath,
            [scriptPath],
            { stdio: 'inherit', env: { ...process.env } }
        );

        child.on('error', (err) => {
            reject(err);
        });

        child.on('close', (code) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`${scriptPath} exited with code ${code}`));
            }
        });
    });
}

async function main() {
    try {
        console.log('Generating Shopify access token...');
        await runScript('auth.js');
        console.log('Shopify access token generated and updated in .env');

        console.log('Starting main application...');
        await runScript('main.cjs');
        console.log('Main application finished.');
    } catch (error) {
        console.error('An error occurred:', error.message);
        process.exit(1);
    }
}

main();
