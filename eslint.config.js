const js = require("@eslint/js");

module.exports = [
  js.configs.recommended,

  {
    files: ["**/*.js"],

    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",

      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        module: "readonly",
        require: "readonly",
        exports: "readonly",
        global: "readonly",
        globalThis: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        setImmediate: "readonly",
        clearImmediate: "readonly",
        queueMicrotask: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        TextEncoder: "readonly",
        TextDecoder: "readonly",
        AbortController: "readonly",
        AbortSignal: "readonly",
        fetch: "readonly",
        Headers: "readonly",
        Request: "readonly",
        Response: "readonly",
        FormData: "readonly",
        Blob: "readonly",
        WebSocket: "readonly",
        structuredClone: "readonly",
        performance: "readonly",
        crypto: "readonly",
      },
    },

    rules: {
      "no-unused-vars": "warn",
      "no-redeclare": ["error", { "builtinGlobals": false }],
      "no-empty": "off",
      "no-useless-escape": "off",
      "no-control-regex": "off",
    },
  },

  {
    files: ["web/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        window: "readonly",
        document: "readonly",
        navigator: "readonly",
        fetch: "readonly",
        EventSource: "readonly",
        requestAnimationFrame: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        TextDecoder: "readonly",
        URL: "readonly",
        console: "readonly",
        Audio: "readonly",
        URL: "readonly",
      },
    },
    rules: { "no-unused-vars": "warn" },
  },

  {
    ignores: [
      "web/vendor/**",
      "node_modules/**",
      "dist/**",
      "output/**",
      "memory/**",
      ".agents/**",
      "skills/packs/**",
      "coverage/**",
      "*.json",
    ],
  },
];
