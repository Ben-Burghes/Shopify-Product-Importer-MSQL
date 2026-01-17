// This script runs a series of scripts in sequence to sync products with Shopify.
const path = require('path');
const { spawn } = require('child_process');
require('dotenv-safe').config({ quiet: true });
const gradient = require('gradient-string');

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function coolIntro() {
    console.clear();
    const introText = [
        "WELCOME TO",
        "THE BURGHES SHOPIFY PRODUCT IMPORTER",
        "..... the crowd goes mild ....."
    ];
    const boxWidth = 60;

    const centeredText = introText.map(line => {
        const padding = ' '.repeat(Math.floor((boxWidth - line.length) / 2));
        return padding + line + padding;
    });

    console.log(gradient.pastel('╔' + '═'.repeat(boxWidth) + '╗'));
    for (const line of centeredText) {
        console.log(gradient.pastel('║' + line + '║'));
    }
    console.log(gradient.pastel('╚' + '═'.repeat(boxWidth) + '╝'));

    await sleep(5000);
    console.clear();
}


function startSpinner(text) {
    const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let i = 0;

    process.stdout.write(` ${text} `);

    const interval = setInterval(() => {
        const frame = frames[i++ % frames.length];
        process.stdout.write('\r ' + text + ' ' + gradient.pastel(frame));
    }, 80);

    return (success = true) => {
        clearInterval(interval);
        const symbol = success ? '✓' : '✗';
        process.stdout.write(
            `\r ${text} \x1b[38;5;${success ? '46' : '196'}m${symbol}\x1b[0m\n`
        );
    };
}

class Particle {
    constructor(x, y, vx, vy, char, color, lifespan) {
        this.x = x;
        this.y = y;
        this.vx = vx;
        this.vy = vy;
        this.char = char;
        this.color = color;
        this.lifespan = lifespan;
        this.age = 0;
    }

    update(gravity) {
        this.x += this.vx;
        this.y += this.vy;
        this.vy += gravity;
        this.age++;
    }

    isAlive() {
        return this.age < this.lifespan;
    }
}

async function celebrate() {
    const terminalWidth = process.stdout.columns;
    const terminalHeight = process.stdout.rows;
    const gravity = 0.05;
    const fireworks = [];
    const particles = [];
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff'];
    const fireworkChars = ['.', '*', '+', "'"];

    function createFirework() {
        const x = Math.random() * terminalWidth;
        const y = terminalHeight;
        const vx = Math.random() * 2 - 1;
        const vy = -(Math.random() * 2 + 2);
        const color = colors[Math.floor(Math.random() * colors.length)];
        fireworks.push(new Particle(x, y, vx, vy, '^', color, 40 + Math.random() * 20));
    }

    function explode(firework) {
        const numParticles = 100 + Math.floor(Math.random() * 100);
        for (let i = 0; i < numParticles; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = Math.random() * 3 + 1;
            const vx = Math.cos(angle) * speed;
            const vy = Math.sin(angle) * speed;
            const char = fireworkChars[Math.floor(Math.random() * fireworkChars.length)];
            const lifespan = 40 + Math.random() * 20;
            particles.push(new Particle(firework.x, firework.y, vx, vy, char, firework.color, lifespan));
        }
    }

    let frames = 0;
    const maxFrames = 200;

    const animationInterval = setInterval(() => {
        console.clear();
        frames++;

        if (frames > maxFrames && fireworks.length === 0 && particles.length === 0) {
            clearInterval(animationInterval);
            const successMessage = `
██████╗  ██████╗ ███╗   ██╗███████╗
██╔══██╗██╔═══██╗████╗  ██║██╔════╝
██║  ██║██║   ██║██╔██╗ ██║█████╗  
██║  ██║██║   ██║██║╚██╗██║██╔══╝  
██████╔╝╚██████╔╝██║ ╚████║███████╗
╚═════╝  ╚═════╝ ╚═╝  ╚═══╝╚══════╝
`;

            console.log(gradient.pastel(successMessage));
            console.log(gradient.pastel('        🚀 PIPELINE COMPLETE 🚀'));
            process.stdout.write('\x07');
            return;
        }

        if (Math.random() < 0.05 && frames < maxFrames / 2) {
            createFirework();
        }

        fireworks.forEach((f, i) => {
            f.update(0); // No gravity for the rocket
            if (!f.isAlive() || f.vy >= 0) {
                explode(f);
                fireworks.splice(i, 1);
            }
        });

        particles.forEach((p, i) => {
            p.update(gravity);
            if (!p.isAlive()) {
                particles.splice(i, 1);
            }
        });

        [...fireworks, ...particles].forEach(p => {
            if(p.x > 0 && p.x < terminalWidth && p.y > 0 && p.y < terminalHeight) {
                process.stdout.write(`\x1b[${Math.round(p.y)};${Math.round(p.x)}H`);
                const rgb = hexToRgb(p.color);
                process.stdout.write(`\x1b[38;2;${rgb.r};${rgb.g};${rgb.b}m${p.char}\x1b[0m`);
            }
        });

    }, 50);
}

function hexToRgb(hex) {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16)
    } : { r: 255, g: 255, b: 255 }; // Return white on failure
}


function renderProgressBar(current, total) {
    const width = 30;
    const percent = Math.round((current / total) * 100);
    const filled = Math.round((width * current) / total);
    const empty = width - filled;

    const bar = '█'.repeat(filled) + '░'.repeat(empty);
    const progressLine = `[${bar}] ${percent}%`;

    process.stdout.write('\x1b[s');
    process.stdout.write('\x1b[999B');
    process.stdout.write('\r' + gradient.pastel(progressLine));
    process.stdout.write('\x1b[u');

    if (percent === 100) {
        celebrate();
    }
}


const STEPS = [
    'GenerateCSV.cjs',
    'Compare.cjs',
    'ProductSync.cjs',
    'RemoveFailures.cjs',
    'CleanUp.cjs',
    'MetafieldSync.cjs'
];

function runScript(label, scriptPath) {
    return new Promise((resolve, reject) => {
        const stopSpinner = startSpinner(`Running ${label}`);

        const child = spawn(
            process.execPath,
            [scriptPath],
            { stdio: 'inherit', env: { ...process.env } }
        );

        child.on('error', (err) => {
            stopSpinner(false);
            reject(err);
        });

        child.on('close', (code) => {
            if (code === 0) {
                stopSpinner(true);
                resolve();
            } else {
                stopSpinner(false);
                reject(new Error(`${label} exited with code ${code}`));
            }
        });
    });
}


async function runScriptsSequentially() {
    await coolIntro();

    let completed = 0;
    const total = STEPS.length;

    try {
        for (const step of STEPS) {
            let folder = 'Upload';
            if (step === 'GenerateCSV.cjs') folder = 'DB';
            if (step === 'RemoveFailures.cjs' || step === 'CleanUp.cjs') folder = 'Remove';

            await runScript(
                step,
                path.join(__dirname, folder, step)
            );

            completed++;
            renderProgressBar(completed, total);
        }

        setTimeout(() => process.exit(0), 15000);
    } catch (err) {
        console.error('\n Pipeline failed:', err.message);
        process.exit(1);
    }
}


runScriptsSequentially();