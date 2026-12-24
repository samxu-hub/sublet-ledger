const { bootstrap } = require('./services/bootstrap');

App({
  globalData: {
    version: '0.2.1'
  },
  onLaunch: function () {
    bootstrap();
  }
});
