'use strict';
// 不依赖 node --test 的子进程调度器，DSH 等受限环境里也可以直接运行。
require('../seat-allocation.test.cjs');
require('./api-handlers.test.cjs');
require('./tools-core.test.cjs');
require('./blog-ui.test.cjs');
require('./admin-ui.test.cjs');
require('./pages.test.cjs');
