/* Signed-rate stereo PCM playback, with direct vinyl-style release to the transport rate. */
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const JOG={max:8,attack:.055,holdTimeout:.095,brake:.018,resume:.26,coastBase:.18,coastScale:.115,coastMax:1.0};
class VinylScratch extends AudioWorkletProcessor {
  constructor(){
    super();this.channels=[];this.length=0;this.id=0;this.running=false;
    this.reset();
    this.port.onmessage=({data:m})=>{
      if(m.type==='load'){this.running=false;this.channels=m.channels;this.length=this.channels[0]?.length||0;this.reset();return;}
      if(m.type==='start'){this.reset();this.id=m.id;this.pos=clamp(m.position*sampleRate,0,Math.max(0,this.length-1));this.running=!!this.length;return;}
      if(m.id!==this.id||!this.running)return;
      if(m.type==='rate'&&this.phase==='hold'){
        const rate=clamp(Number(m.rate)||0,-JOG.max,JOG.max);
        if(rate!==0&&(this.target===0||Math.sign(rate)!==Math.sign(this.target))){this.attackAge=0;this.attackFrom=this.speed;}
        this.target=rate;this.age=0;
      }
      if(m.type==='grab'){this.phase='hold';this.target=0;this.age=0;this.attackAge=0;this.attackFrom=this.speed;}
      if(m.type==='release'){
        this.resume=!!m.resume;
        this.phaseAge=0;
        // Keep the exact instantaneous audible rate. No jump, no stop/restart.
        this.returnFrom=this.speed;
        this.returnTo=this.resume?1:0;
        const gap=Math.abs(this.returnFrom-this.returnTo);
        const moving=m.coast!==false&&this.age<sampleRate*JOG.holdTimeout;
        this.startup=!!m.startup;
        this.returnTime=this.startup?JOG.resume:gap<.002?.016:
          moving&&(this.returnFrom>this.returnTo||this.returnFrom<0)?
            clamp(JOG.coastBase+gap*JOG.coastScale,JOG.resume,JOG.coastMax):JOG.resume;
        this.phase=this.startup?'startup':moving&&(this.returnFrom>this.returnTo||this.returnFrom<0)?'coast':'return';
      }
      if(m.type==='stop'){this.running=false;this.speed=this.target=this.amp=0;}
    };
  }
  reset(){this.pos=0;this.speed=0;this.target=0;this.amp=0;this.age=0;this.report=0;this.travel=0;this.phase='hold';this.phaseAge=0;this.attackAge=0;this.attackFrom=0;this.returnFrom=0;this.returnTo=0;this.returnTime=JOG.resume;this.startup=false;this.resume=false;}
  message(done=false){this.port.postMessage({id:this.id,position:this.pos/sampleRate,rate:this.speed,travel:this.travel/sampleRate,phase:this.phase,done});}
  process(inputs,outputs){
    const out=outputs[0];if(!out?.length||!this.running||!this.length)return true;
    const dt=1/sampleRate,follow=1-Math.exp(-dt/.008),brake=1-Math.exp(-dt/JOG.brake),gainFollow=1-Math.exp(-dt/.008);
    for(let i=0;i<out[0].length;i++){
      let done=false;
      if(this.phase==='hold'){
        if(++this.age>sampleRate*JOG.holdTimeout)this.target=0;
        if(this.target===0){this.speed+=(0-this.speed)*brake;if(Math.abs(this.speed)<.002)this.speed=0;}
        else{
          this.attackAge+=dt;
          const u=Math.min(1,this.attackAge/JOG.attack),q=u*u;
          // Quadratic takeoff. Ordinary input updates do not restart the ramp.
          const desired=this.attackFrom+(this.target-this.attackFrom)*q;
          this.speed+=(desired-this.speed)*follow;
        }
      }else if(this.phase==='coast'||this.phase==='return'||this.phase==='startup'){
        this.phaseAge+=dt;const u=Math.min(1,this.phaseAge/this.returnTime);
        // Fast release: quadratic ease-out towards 1x (or 0x when paused).
        // Slow/reverse release never inserts an artificial stop. Reverse passes
        // through zero only as part of the same continuous signed-rate curve.
        const q=this.startup?u*u:this.phase==='coast'?1-(1-u)*(1-u):u<.5?2*u*u:1-2*(1-u)*(1-u);
        this.speed=this.returnFrom+(this.returnTo-this.returnFrom)*q;
        done=u===1;
      }
      this.amp+=(Math.min(1,Math.abs(this.speed)*8)-this.amp)*gainFollow;
      const ix=Math.floor(this.pos),frac=this.pos-ix,next=Math.min(ix+1,this.length-1);
      const atEdge=(this.pos<=0&&this.speed<0)||(this.pos>=this.length-1&&this.speed>0);
      for(let c=0;c<out.length;c++){
        const data=this.channels[Math.min(c,this.channels.length-1)];
        out[c][i]=atEdge?0:(data[ix]+(data[next]-data[ix])*frac)*this.amp;
      }
      this.pos=clamp(this.pos+this.speed,0,this.length-1);this.travel+=this.speed;
      if(done){this.running=false;this.message(true);break;}
    }
    this.report+=out[0].length;
    if(this.running&&this.report>=sampleRate*.016){this.report=0;this.message();}
    return true;
  }
}
registerProcessor('vinyl-scratch',VinylScratch);
