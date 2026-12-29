'use strict';

const path = require('node:path');

// 仅在调用对应功能时加载依赖，保留纯 CSV 读取和主题查询的无依赖入口。
module.exports = function need(name) {
  try {
    return require(name);
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    console.error('无法加载 ' + name + ' 所需的依赖，请按技能目录的 package-lock.json 安装');
    console.error('  npm ci --ignore-scripts --prefix "' + path.resolve(__dirname, '..') + '"');
    process.exit(2);
  }
};
