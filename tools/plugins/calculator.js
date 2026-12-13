'use strict';

const name = 'calculator';
const description =
  'count ekspresi matematika. input: ekspresi string (example: "2 + 2 * 3")';

function run(input) {
  try {
    // Sanitize — allow only math characters
    const sanitized = String(input).replace(/[^0-9+\-*/.() %^]/g, '');
    if (!sanitized) return 'input invalid';
    const result = Function(`"use strict"; return (${sanitized})`)();
    return `${sanitized} = ${result}`;
  } catch (err) {
    return `error: ${err.message}`;
  }
}

module.exports = { name, description, run };
