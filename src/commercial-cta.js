// Public intake never grants payment authorization. Payment is arranged after acceptance.
const INTAKE_URL='https://tally.so/r/WOL5eP';
function mount(){
  const intake=document.querySelector('[data-commercial-intake]');if(intake)intake.href=INTAKE_URL;
  const payment=document.querySelector('[data-commercial-payment]');
  if(payment){payment.removeAttribute('href');payment.setAttribute('aria-disabled','true');payment.textContent='Payment link issued after acceptance';}
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
