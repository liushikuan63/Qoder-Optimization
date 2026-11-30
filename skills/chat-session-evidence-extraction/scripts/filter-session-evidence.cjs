#!/usr/bin/env node

/**
 * Filter Qoder session JSONL to extract verifiable evidence
 * Usage: node filter-session-evidence.cjs <session-jsonl-path> [options]
 * 
 * Options:
 *   --output <path>     Output file path (default: D:\Temp\session-evidence-<timestamp>.jsonl)
 *   --human-only        Only extract human messages
 *   --errors-only       Only extract tool errors
 *   --keywords <list>   Comma-separated keywords to filter (e.g., "纠正,失败,验证")
 * 
 * Output: Filtered JSONL file with matched entries
 */

const fs = require('fs');
const path = require('path');

function parseArgs() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0].startsWith('--')) {
    console.error('Usage: node filter-session-evidence.cjs <session-jsonl-path> [options]');
    process.exit(1);
  }

  const inputPath = args[0];
  const options = {
    outputPath: null,
    humanOnly: false,
    errorsOnly: false,
    keywords: []
  };

  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--output' && args[i + 1]) {
      options.outputPath = args[++i];
    } else if (args[i] === '--human-only') {
      options.humanOnly = true;
    } else if (args[i] === '--errors-only') {
      options.errorsOnly = true;
    } else if (args[i] === '--keywords' && args[i + 1]) {
      options.keywords = args[++i].split(',').map(k => k.trim());
    }
  }

  if (!options.outputPath) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    options.outputPath = path.join('D:\\Temp', `session-evidence-${timestamp}.jsonl`);
  }

  return { inputPath, options };
}

function matchesFilter(entry, options) {
  // Human messages filter
  if (options.humanOnly && entry.origin?.kind !== 'human') {
    return false;
  }

  // Tool errors filter
  if (options.errorsOnly) {
    const hasError = entry.tool_result?.is_error === true;
    if (!hasError) return false;
  }

  // Keywords filter
  if (options.keywords.length > 0) {
    const text = JSON.stringify(entry);
    const hasKeyword = options.keywords.some(kw => text.includes(kw));
    if (!hasKeyword) return false;
  }

  return true;
}

function main() {
  const { inputPath, options } = parseArgs();

  if (!fs.existsSync(inputPath)) {
    console.error(`Error: Input file not found: ${inputPath}`);
    process.exit(1);
  }

  const inputStream = fs.createReadStream(inputPath, { encoding: 'utf8' });
  const outputStream = fs.createWriteStream(options.outputPath, { encoding: 'utf8' });

  let lineNumber = 0;
  let matchedCount = 0;
  let buffer = '';

  inputStream.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop(); // Keep incomplete line in buffer

    for (const line of lines) {
      if (!line.trim()) continue;
      lineNumber++;

      try {
        const entry = JSON.parse(line);
        if (matchesFilter(entry, options)) {
          outputStream.write(line + '\n');
          matchedCount++;
        }
      } catch (err) {
        // Skip malformed lines
        console.error(`Warning: Failed to parse line ${lineNumber}: ${err.message}`);
      }
    }
  });

  inputStream.on('end', () => {
    // Process remaining buffer
    if (buffer.trim()) {
      lineNumber++;
      try {
        const entry = JSON.parse(buffer);
        if (matchesFilter(entry, options)) {
          outputStream.write(buffer + '\n');
          matchedCount++;
        }
      } catch (err) {
        console.error(`Warning: Failed to parse last line: ${err.message}`);
      }
    }

    outputStream.end();
  });

  outputStream.on('finish', () => {
    console.log(`Filtered ${matchedCount} entries from ${lineNumber} lines`);
    console.log(`Output: ${options.outputPath}`);
    console.log(`File size: ${(fs.statSync(options.outputPath).size / 1024).toFixed(2)} KB`);
  });

  inputStream.on('error', (err) => {
    console.error(`Error reading input: ${err.message}`);
    process.exit(1);
  });

  outputStream.on('error', (err) => {
    console.error(`Error writing output: ${err.message}`);
    process.exit(1);
  });
}

main();
