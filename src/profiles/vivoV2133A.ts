import type {SitCalibration} from '../deviceProfile.ts';

// 旧版 vivo SIT 真机校准原值。所有坐标为竖屏像素，不按新机分辨率缩放。
export const vivoV2133A:SitCalibration={
  id:'vivo-v2133a-4239',
  app:'cn.gov.pbc.dcep',model:'V2133A',screen:'1080x2376',version:'1.6.0.4239',
  keyboards:{login:'login','login-num':'login-num',pwd:'pwd',amount:'amount'},
  memoIme:'com.baidu.input_vivo',
  calendar:{column:[680,1270,1080,1950],maxJump:260},
  funds:{amountRight:800,confirm:[936,2080],dismiss:[937,2085],buttonTop:1690},
  amount:{left:20,draftLeft:1,right:790,top:1640,bottom:2240},
  points:{collectConfirm:[935,2090],quickBrowse:[844,506],quotaDelete:[935,1670],quotaCollapse:[675,2100]},
  recipientDigits:[[260,2168],[132,1708],[398,1708],[664,1708],[132,1862],[398,1862],[664,1862],[132,2016],[398,2016],[664,2016]],
  openingToast:[40,590,1040,2210],
  quota:{
    fieldTop:417,editTop:441,rowTolerance:45,minGap:90,lastBottom:1900,
    digits:[[270,2090],[135,1595],[402,1595],[669,1595],[135,1758],[402,1758],[669,1758],[135,1921],[402,1921],[669,1921]],
    left:69,right:1011,labelTop:705,rowStep:459,trackTop:612,dragMs:590,
    lowerFrom:962,lowerTo:[693,784,817],restoreTo:1020,
    restoreFirst:{spend:708,transfer:720},restoreDaily:794,restoreAnnual:{lower:805,upper:830},
  },
  smallPay:{left:75,right:1005,labelTop:1929,trackTop:1850,lowerTo:735,restoreTo:1009,dragMs:560},
  cards:{offset:22,minGap:80,rowTolerance:125,dragMs:900},
  areas:{
    passwordPadding:60,qrMin:300,transactionTop:320,transactionBottom:2240,noticeLeft:76,noticeRight:1004,
    cityIndex:900,cityTop:530,cityBottom:2110,inputTop:100,popupTop:150,popupRight:230,
  },
  // 快付管理页轮播时控件树为空。只识别“已开通 1 家”和“虚拟推送 已开通 1 个钱包”。
  signedVirtual:{
    summary:[91,1430,369,1589,'08d5ed3c3a6cdd9dec807d89f595618794c0f707e02cefcaa644c85cb4b06a2a'],
    row:[253,1672,555,1817,'b713faeb8f1d73356942fbe06e6f9d2d195efb6d5bf353dc48a287e845051711']
  },
  marks:{
    quotaNumbers:[20,1520,795,2170,'2bdd710749455b24793a89605040f76e0291b14026bc4dc3d4cffa1db9f747ea'],
    quotaDelete:[824,1526,1040,1826,'d3708e9af815c3ca8e5cf4d2c5df32e040550c99278b5e4b04f00f6057fe60d2'],
    keypad:[15,1642,790,2240,'c9090c0c4f709637ac0e0fd0ce099e203576af542181b70580253ced2cec9c3d'],
    heading:[369,114,709,190,'5f718cac3368615c746d0be230c980cee47d3abf9caf66de71eb3f36693d23aa'],
    available:[88,460,353,624,'d7483e76dba773f53a6a4a3ac093bd0b0a7e0d8313729d232cc471aad9032ee8'],
    browse:[745,460,995,548,'f52f88190411beff24d43c7363d6115d7ce0cf2bebcc61f868f13d1b38e6897d'],
    // 按钮边框随渲染变化，仅核对“一键开通”文字的黑白轮廓。
    enable:[405,1145,685,1229,'bc242842074a0f23208cc81cfb52d5079c7e43c49b3153fd4955afc04499c7ed','text'],
    empty:[90,1440,336,1620,'4b9a6912c68d193320f406a20c769c9017cffd0551ded550378d7564f617701b']
  },
};
