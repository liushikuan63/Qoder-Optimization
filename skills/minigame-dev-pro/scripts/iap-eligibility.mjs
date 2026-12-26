#!/usr/bin/env node
// 仅根据平台和变现方式列出材料要求。账号开通状态须在平台后台核实。
import { pathToFileURL } from 'node:url';
import { parseArgs } from './lib/output-formatter.mjs';

export function includesIap(monetization) {
  return /\b(iap|hybrid)\b/i.test(String(monetization));
}

export function evaluate({ platform = 'wechat', subject = 'enterprise', monetization = 'iaa' } = {}) {
  const result = {
    platform,
    subject,
    monetization,
    softCopyright: 'pending',
    versionNumber: 'pending',
    trafficMaster: 'pending',
    virtualPayment: { android: 'pending', ios: 'pending', api: 'pending-verify' },
    note: '按主管部门要求核实出版审批、版号和运营资质。按平台规则及账号后台核实流量主与支付权限。',
  };
  if (platform === 'wechat') {
    if (includesIap(monetization)) {
      result.softCopyright = 'required';
      result.versionNumber = 'required';
      result.note += '微信含内购的备案须提交网络游戏出版物号核发单和软著登记证书。';
    } else if (monetization === 'iaa') {
      result.softCopyright = 'conditional';
      result.note += '微信 IAA 备案遇名称含英文或“软件”、品牌或公众人物合作等情形须提交软著证书或对应授权材料。';
    }
    result.virtualPayment.api = 'wx.requestMidasPayment';
    result.virtualPayment.itemApi = 'wx.requestMidasPaymentGameItem';
    result.note += '微信 iOS 虚拟支付须核对签约状态，未开通时隐藏充值和商城等入口，禁止引导外部支付。';
  } else if (platform === 'douyin') {
    result.softCopyright = 'required';
    result.note += '抖音软著材料须与官网登记一致，权利人与平台主体不一致时先提交授权证明。同一软著仅支持一款小游戏在该平台在线运营。';
  } else {
    result.note += '该平台资质要求待核实。';
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(evaluate(parseArgs()), null, 2));
}
