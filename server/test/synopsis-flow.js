const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const request=require('supertest');
const crypto=require('node:crypto');
process.env.NODE_ENV='test';
process.env.JWT_SECRET=crypto.randomBytes(32).toString('hex');
process.env.JWT_REFRESH_SECRET=crypto.randomBytes(32).toString('hex');
process.env.REDIS_ENABLED='false';
const User=require('../src/modules/auth/auth.model');
const {createApp}=require('../src/app');
const {attachSocketGateway}=require('../src/sockets');
const connect=require('socket.io-client').io;
function nextEvent(socket,name){
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Timeout on '+name)),5000);
  socket.once(name,data=>{clearTimeout(timer);resolve(data)});
 });
}
async function run(){
 await mongoose.connect('mongodb://127.0.0.1:27017/intervai_test_'+crypto.randomUUID(),{serverSelectionTimeoutMS:3000});
 const app=createApp(),server=require('http').createServer(app);
 const io=await attachSocketGateway({server,app,isAllowedOrigin:()=>true});
 const clients=[];
 try{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const url='http://127.0.0.1:'+server.address().port;
  const api=request(url);
  let roomId;
  for(let i=0;i<3;i++){
   const email='member'+i+'@example.org',password='TestOnly!7634';
   await User.create({fullName:'Member '+i,email,accountRole:'STUDENT',passwordHash:password,isEmailVerified:true});
   const login=await api.post('/api/auth/login').send({email,password});
   const {token}=login.body.data;
   const res=await api.post('/api/interviews/'+(i?'join':'p2p')).set('Authorization','Bearer '+token).send(i?{roomCode:roomId}:{topic:'Group practice'});
   assert.ok(res.body.success,res.text);
   roomId=res.body.data.interview.roomCode;
   const socket=connect(url,{auth:{token},transports:['websocket'],forceNew:true});
   clients.push(socket);
   socket.on('room:error',console.error);socket.on('connect_error',console.error);
   const ready=nextEvent(socket,'room-state');
   socket.emit('join-room',{roomId});
   const state=await ready;
   assert.equal(state.participants.length,i+1);
  }
  const [a,b,c]=clients;
  const emit=(client,event,data={})=>client.timeout(3000).emitWithAck(event,{roomId,...data});
  const chat=nextEvent(c,'chat:message');
  b.emit('chat:message',{roomId,text:'How does this loop work?'});
  assert.equal((await chat).text,'How does this loop work?');
  let version=0; const edit=socket=>emit(socket,'code-change',{version,code:'print(42)',language:'python'});
  assert.equal((await edit(b)).ok,false);
  const synced=nextEvent(c,'code-update');
  assert.equal((await edit(a)).ok,true);
  assert.equal((await synced).code,'print(42)'); version++;
  const requested=nextEvent(a,'coding:token:requested');
  await emit(b,'coding:token:request');
  const {requester}=await requested;
  const grant=await emit(a,'coding:token:grant',{targetUserId:requester.userId,targetSocketId:requester.socketId,targetUserName:requester.userName});
  assert.ok(grant.ok,JSON.stringify(grant));
  assert.equal((await edit(b)).ok,true);
  version++;
  assert.equal((await edit(a)).ok,false);
  assert.equal((await edit(c)).ok,false);
  console.log('Three-person room, chat and exclusive editor transfer passed');
  const email='interviewer@example.org',password='TestOnly!7634';
  await User.create({fullName:'Test Host',email,accountRole:'COMPANY',passwordHash:password,isEmailVerified:true});
  const host=(await api.post('/api/auth/login').send({email,password})).body.data.token;
  async function post(token,path,body){
    const r=await api.post('/api/'+path).set('Authorization','Bearer '+token).send(body);
    assert.ok(r.body.success,path+' '+r.body.message);
    return r.body.data;
  }
  const round=await post(host,'interviews',{title:'Technical interview',settings:{enableSecondaryCamera:true},interviewType:'CODING',invitedCandidateEmail:'member0@example.org',questions:[{title:'Integer sum',type:'CODING',prompt:'Add two integers.',testCases:[{input:'2 3',expectedOutput:'5'}]}]});
  assert.equal(round.questions[0].testCases[0].expectedOutput,'5');
  const {_id:interviewId,roomCode}=round.interview;
  await post(a.auth.token,'interviews/join',{roomCode});
  await post(host,'interviews/'+interviewId+'/start',{});
  for(const violationType of ['TAB_SWITCH_DETECTED','FULLSCREEN_EXIT']){
    await post(a.auth.token,'monitoring/violations',{interviewId,violationType});
  }
  const {pairingToken}=await post(a.auth.token,'monitoring/dual-camera/token',{interviewId});
  const phone=connect(url,{auth:{pairingToken},transports:['websocket'],forceNew:true});
  clients.push(phone);
  phone.on('connect_error',e=>console.error(e.message));phone.on('error-event',console.error);
  const paired=nextEvent(phone,'dual-camera:session');
  phone.emit('dual-camera:join',{interviewId,roomCode});
  assert.ok((await paired).reconnectToken);
  console.log('Interview creation, custom cases, joining, start, event logging and secondary camera pairing passed');
 }finally{clients.forEach(s=>s.disconnect());await io.close();await mongoose.connection.dropDatabase();await mongoose.disconnect()}
}
run().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)});
