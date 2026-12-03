export const MATLESS_POP_OUT='matless-popout';
export const MATLESS_PROTOCOL_PENDING='Native matless registration and Pop Out Cut are unavailable while the Portrait 4 command sequence is being verified.';

// This envelope is for print proofs and packing. It reserves a continuous
// uncut border without claiming measured roller footprints or a device origin.
export const MATLESS_LETTER_PROOF=Object.freeze({
  id:'portrait4-letter-matless-proof-v1',
  paper:'Letter',width:215.9,height:279.4,
  reserve:Object.freeze({left:10,right:10,leading:10,trailing:10})
});

export function isMatless(plan){
  return plan?.settings?.media_handling===MATLESS_POP_OUT||plan?.media_handling===MATLESS_POP_OUT;
}
