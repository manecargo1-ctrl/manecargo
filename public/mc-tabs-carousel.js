(function(){
  function initMcTabCarousel(){
    const wrappers=document.querySelectorAll(".nav-wrapper");
    wrappers.forEach((wrap,idx)=>{
      const track=wrap.querySelector(".nav-links");
      if(!track||track.dataset.mcCarouselInit)return;
      track.dataset.mcCarouselInit="1";
      const origButtons=Array.from(track.children);
      if(origButtons.length<4)return;
      origButtons.forEach(btn=>{
        const clone=btn.cloneNode(true);
        clone.setAttribute("aria-hidden","true");
        clone.classList.add("mc-clone-tab");
        track.appendChild(clone);
      });
      let paused=localStorage.getItem("mc_tabs_paused")==="1";
      let hoverPaused=false;
      let pos=track.scrollLeft||0;
      const pauseBtn=document.createElement("button");
      pauseBtn.type="button";
      pauseBtn.className="mc-carousel-toggle";
      function syncBtn(){
        pauseBtn.innerHTML=paused?"<i class=\"fas fa-play\"></i> Circular":"<i class=\"fas fa-pause\"></i> Pausar";
        pauseBtn.title=paused?"Retomar circulação das abas":"Pausar circulação das abas";
        pauseBtn.classList.toggle("is-paused",paused);
      }
      syncBtn();
      pauseBtn.addEventListener("click",(e)=>{
        e.stopPropagation();
        paused=!paused;
        localStorage.setItem("mc_tabs_paused",paused?"1":"0");
        syncBtn();
      });
      wrap.appendChild(pauseBtn);
      wrap.addEventListener("mouseenter",()=>{hoverPaused=true;});
      wrap.addEventListener("mouseleave",()=>{hoverPaused=false;pos=track.scrollLeft;});
      wrap.addEventListener("touchstart",()=>{hoverPaused=true;},{passive:true});
      wrap.addEventListener("touchend",()=>{setTimeout(()=>{pos=track.scrollLeft;hoverPaused=false;},1200);});
      window.scrollNav=function(delta){
        pos=track.scrollLeft+delta;
        track.scrollTo({left:pos,behavior:"smooth"});
      };
      let lastTs=0;
      function step(ts){
        if(!lastTs)lastTs=ts;
        const dt=Math.min(50,ts-lastTs);
        lastTs=ts;
        if(!paused&&!hoverPaused){
          const half=track.scrollWidth/2;
          if(half>0){
            pos+=dt*0.032;
            if(pos>=half)pos-=half;
            track.scrollLeft=pos;
          }
        }else{
          pos=track.scrollLeft;
        }
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",initMcTabCarousel);
  else initMcTabCarousel();
})();