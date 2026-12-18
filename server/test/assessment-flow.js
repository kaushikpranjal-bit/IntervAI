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
const judge=require('../src/integrations/judge0/judge0.service');
judge.executeCode=async({stdin})=>({outcome:'ACCEPTED',stdout:String(Number(stdin)**2),time:'0.01'});
async function run(){
  await mongoose.connect('mongodb://127.0.0.1:27017/intervai_test_'+crypto.randomUUID(),{serverSelectionTimeoutMS:3000});
  try{
    const api=request(createApp());
    async function client(accountRole){
      const email=accountRole.toLowerCase()+'@example.org',password='TestOnly!90834';
      await User.create({fullName:'Demo '+accountRole,accountRole,email,passwordHash:password,isEmailVerified:true});
      const login=await api.post('/api/auth/login').send({email,password});
      assert.equal(login.status,200,login.text);
      return async(method,path,body,expected=200)=>{
        const res=await api[method]('/api/assessments'+path).set('Authorization','Bearer '+login.body.data.token).send(body);
        assert.equal(res.status,expected,path+' '+res.text);return res.body;
      };
    }
    const a=await client('ADMIN'),s=await client('STUDENT');
    await s('get','/admin/problems',undefined,403);
    const c=await a('post','/admin/contests',{title:'Practice',duration:30,startTime:new Date(Date.now()-10000),endTime:new Date(Date.now()+3600000)});
    const p=await a('post','/admin/problems',{title:'Square',description:'Square the input'});
    await a('post','/admin/problems/'+p.id+'/test-cases/batch',[{input:'17',expectedOutput:'289'}]);
    const path='/contests/'+c.id;
    await a('post','/admin'+path+'/problems',{problemId:p.id,points:100,displayOrder:1});
    await a('post','/admin'+path+'/publish');
    await s('post',path+'/enroll');
    await s('get',path+'/problems',undefined,403);
    const e=await s('post',path+'/start');
    assert.equal((await s('post',path+'/start')).deadline,e.deadline);
    assert.equal((await s('get',path+'/problems'))[0].cases,undefined);
    const body={contestId:c.id,problemId:p.id,sourceCode:'print(int(input())**2)',languageId:71};
    const sub=await s('post','/submissions',body);
    for(let i=0;i<30;i++){
      const result=await s('get','/submissions/'+sub.submissionId);
      if(result.status==='ACCEPTED')break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal((await s('get',path+'/leaderboard'))[0].score,100);
    await s('post',path+'/finish');
    await s('post','/submissions',body,403);
    console.log('Assessment flow passed');
  }finally{await mongoose.connection.dropDatabase();await mongoose.disconnect()}
}
run().then(()=>process.exit(0)).catch(err=>{console.error(err);process.exit(1)});
