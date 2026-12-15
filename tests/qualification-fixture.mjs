// Reviewed, local-only regression fixture derived from the CLI browser test.
export const capture={
  schema:'faultline.capture.v1',
  source:{
    html:'<label>Name <input id="name"></label><button id="save" aria-disabled="true">Save</button><section id="noise"><p>unrelated diagnostics</p></section>',
    css:'button{display:block} #noise{color:gray}',
    js:"const name=document.querySelector('#name'),save=document.querySelector('#save');name.addEventListener('input',()=>save.dataset.name=name.value);save.addEventListener('click',()=>save.setAttribute('aria-disabled',save.dataset.name==='alice'?'true':'false'));"
  },
  oracle:{kind:'dom_attribute',selector:'#save',property:'aria-disabled',equals:'true',action:{kind:'sequence',steps:[{kind:'set_value',selector:'#name',value:'alice'},{kind:'click',selector:'#save'}]}},
  provenance:{adapter:'faultline-local-qualification'}
};
