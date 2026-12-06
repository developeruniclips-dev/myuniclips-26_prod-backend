'use strict';
// Paystack official Transfers guide, reviewed 7 December 2026:
// https://support.paystack.com/en/articles/2132866 : Nigeria minimum NGN 50.
// Provider constraint only; not a UniClips minimum. Debt is never cancelled here.
const minimumMinor=5000;
function assertTransfer(amount){require('./security').minor(amount);if(amount<minimumMinor)require('./security').fail('PROVIDER_MINIMUM');}
module.exports={minimumMinor,assertTransfer};
