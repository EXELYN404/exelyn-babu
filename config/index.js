const dotenv = require('dotenv');
const path = require('path');

// Load environment variables from the .env file
// Pastikan file .env ada di root proyek
dotenv.config({ path: path.resolve(__dirname, '../.env') });

/**
 * Objek konfigurasi aplikasi.
 * Read a value from process.env or provide a default.
 */
const config = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  GREETING_MESSAGE: process.env.GREETING_MESSAGE || 'Hello World (default)',
  // Contoh konfigurasi sensitif lainnya:
  // API_KEY: process.env.API_KEY,
  // DB_HOST: process.env.DB_HOST,
};

// Basic validation to ensure required configuration exists (optional for Hello World)
if (!config.GREETING_MESSAGE) {
  console.warn('WARNING: GREETING_MESSAGE not set in .env or default. Using "Hello World (fallback)".');
  config.GREETING_MESSAGE = 'Hello World (fallback)';
}

module.exports = config;