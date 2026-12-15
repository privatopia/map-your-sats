// Synthetic wallet exports, every value fake. Headers and value formats follow the source code
// named in VENDOR.md; no real export was available. Cross-file payment hashes (same payment in
// two wallets): H1 Bull send -> Blink invoice, H2 Zeus payment -> Alby Hub receipt, H3 Phoenix
// send -> Zeus invoice, H4 Alby Hub send -> Phoenix receipt. Each hash is SHA-256 of 32 bytes
// 0x11, 0x22, 0x33 and 0x44.

export const BLINK_SAMPLE = [
  'id,walletId,type,credit,debit,fee,currency,timestamp,pendingConfirmation,journalId,lnMemo,usd,feeUsd,recipientWalletId,username,memoFromPayer,paymentHash,pubkey,feeKnownInAdvance,address,txHash,displayAmount,displayFee,displayCurrency',
  'aaaaaaaaaaaaaaaaaaaaaaa1,00000000-fake-4000-8000-000000000001,invoice,21000,0,0,BTC,Sun May 03 2026 10:15:02 GMT+0000 (Coordinated Universal Time),false,bbbbbbbbbbbbbbbbbbbbbbb1,from bull (fake),12.6,0,,,,02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc,,false,,02d449a31fbb267c8f352e9968a79e3e5fc95c1bbeaa502fd6454ebde5a4bedc,1260,0,USD',
  'aaaaaaaaaaaaaaaaaaaaaaa2,00000000-fake-4000-8000-000000000001,payment,0,3012,12,BTC,Mon May 04 2026 08:00:40 GMT+0000 (Coordinated Universal Time),false,bbbbbbbbbbbbbbbbbbbbbbb2,coffee (fake),1.81,0.01,,,,cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc,02ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff,true,,cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc,181,1,USD',
  'aaaaaaaaaaaaaaaaaaaaaaa3,00000000-fake-4000-8000-000000000001,onchain_receipt,100000,0,0,BTC,Tue May 05 2026 18:30:00 GMT+0000 (Coordinated Universal Time),false,bbbbbbbbbbbbbbbbbbbbbbb3,,60,0,,,,dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd,,false,bc1qfakefakefakefakefakefakefakefakefake0,dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd,6000,0,USD',
].join('\n');

export const ZEUS_INVOICES_SAMPLE = [
  'Amount Paid (sat),Payment Request,Payment Hash,Memo,Note,Creation Date,Expiry',
  '"10000","lnbc100u1pfakefakefake","deb0e38ced1e41de6f92e70e80c418d2d356afaaa99e26f5939dbc7d3ef4772a","from phoenix (fake)","","Wed May 06 2026 09:12:00 GMT+0200 (Central European Summer Time)","Expired"',
  '"2100.5","lnbc21005n1pfakefakefake","eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee","zap (fake)","","Thu May 07 2026 21:00:00 GMT+0200 (Central European Summer Time)","Expired"',
].join('\n');

export const ZEUS_PAYMENTS_SAMPLE = [
  'Destination,Payment Request,Payment Hash,Amount Paid (sat),Memo,Note,Creation Date',
  '"03aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","lnbc500u1pfakefakefake","9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4","50000","to alby hub (fake)","own transfer","Fri May 08 2026 11:00:05 GMT+0200 (Central European Summer Time)"',
].join('\n');

export const ZEUS_ONCHAIN_SAMPLE = [
  'Transaction Hash,Amount (sat),Total Fees (sat),Note,Timestamp',
  '"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff","-250000","420","channel open (fake)","Sat May 09 2026 14:00:00 GMT+0200 (Central European Summer Time)"',
  '"1111111111111111111111111111111111111111111111111111111111111110","300000","0","","Fri May 01 2026 08:00:00 GMT+0200 (Central European Summer Time)"',
].join('\n');

export const ALBY_HUB_SAMPLE = [
  'id,type,state,invoice,description,descriptionHash,preimage,paymentHash,amount,amountSat,amountMsat,feesPaid,feesPaidSat,feesPaidMsat,updatedAt,createdAt,settledAt,appId,metadata,failureReason',
  '"101","incoming","settled","lnbc500u1pfakefakefake","to alby hub (fake)","","2222222222222222222222222222222222222222222222222222222222222222","9f72ea0cf49536e3c66c787f705186df9a4378083753ae9536d65b3ad7fcddc4","50000000","50000","50000000","0","0","0","2026-05-08T09:00:06Z","2026-05-08T08:59:50Z","2026-05-08T09:00:06Z","1","{""comment"":""fake""}",""',
  '"102","outgoing","settled","lnbc75u1pfakefakefake","to phoenix (fake)","","4444444444444444444444444444444444444444444444444444444444444444","bb391415c05e39d77ca17381d3be3f7d0cd5e5332e5a579311adaa0aa62106e9","7500000","7500","7500000","3000","3","3000","2026-05-10T12:00:02Z","2026-05-10T12:00:00Z","2026-05-10T12:00:02Z","","",""',
  '"103","outgoing","failed","lnbc1u1pfakefakefake","failed attempt (fake)","","","9999999999999999999999999999999999999999999999999999999999999999","100000","100","100000","0","0","0","2026-05-10T12:05:00Z","2026-05-10T12:04:58Z","","","","no route (fake)"',
].join('\n');

export const BULL_BITCOIN_SAMPLE = [
  'date,type,direction,amount_sats,amount_btc,fee_sats,status,txid,network,address,swap_id,preimage,total_swap_fees_sats,send_network,receive_network,send_txid,receive_txid',
  '2026-05-03T10:14:40Z,lightning_send,outgoing,21180,0.00021180,25,completed,2222222222222222222222222222222222222222222222222222222222222220,lightning,,fakeSwap01,1111111111111111111111111111111111111111111111111111111111111111,180,,,,',
  '2026-05-02T16:00:00Z,liquid,incoming,40000,0.00040000,0,confirmed,3333333333333333333333333333333333333333333333333333333333333330,liquid,lq1qqfakefakefakefake,,,,,,,',
].join('\n');
