import 'dotenv/config'
import path from 'node:path'
for (const name of ['DATABASE_URL','JWT_SECRET']) if (!process.env[name]) throw new Error(`${name} is required. Copy .env.example to .env and configure it.`)
if (process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.')
const environment=process.env.NODE_ENV||'development'
const configuredFrontendOrigins=(process.env.FRONTEND_ORIGIN||'http://localhost:5173').split(',').map(value=>value.trim()).filter(Boolean).map(value=>{
  let parsed
  try{parsed=new URL(value)}catch{throw new Error('FRONTEND_ORIGIN must contain valid application origins.')}
  if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password||parsed.pathname!=='/'||parsed.search||parsed.hash)throw new Error('FRONTEND_ORIGIN entries must be origins without credentials, paths, queries or fragments.')
  return parsed.origin
})
const localFrontendOrigins=['http://localhost:5173','http://127.0.0.1:5173']
const uploadDir=process.env.UPLOAD_DIR||'uploads'
const port=Number(process.env.PORT||8000)
const collabPort=Number(process.env.COLLAB_PORT||8010)
const maxUploadMb=Number(process.env.MAX_UPLOAD_MB||100)
const trustProxyHops=Number(process.env.TRUST_PROXY_HOPS||0)
const smtpEnabled=process.env.SMTP_ENABLED==='true'
const smtpHost=process.env.SMTP_HOST||''
const smtpPort=Number(process.env.SMTP_PORT||587)
const smtpUser=process.env.SMTP_USER||''
const smtpPassword=process.env.SMTP_PASSWORD||''
const smtpFrom=process.env.SMTP_FROM||''
const smtpSender=smtpFrom.match(/<([^<>]+)>/)?.[1]||smtpFrom
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be an integer from 1 to 65535.')
if(!Number.isInteger(collabPort)||collabPort<1||collabPort>65535)throw new Error('COLLAB_PORT must be an integer from 1 to 65535.')
if(!Number.isFinite(maxUploadMb)||maxUploadMb<1||maxUploadMb>500)throw new Error('MAX_UPLOAD_MB must be between 1 and 500.')
if(!Number.isInteger(trustProxyHops)||trustProxyHops<0||trustProxyHops>10)throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 10.')
if(environment==='production'&&configuredFrontendOrigins.some(origin=>/^http:\/\/(?:localhost|127\.0\.0\.1)(?::|$)/i.test(origin)))throw new Error('FRONTEND_ORIGIN must not use localhost in production.')
if(!Number.isInteger(smtpPort)||smtpPort<1||smtpPort>65535)throw new Error('SMTP_PORT must be an integer from 1 to 65535.')
if(smtpEnabled&&(!smtpHost||/[\s/@]/.test(smtpHost)||!smtpUser||!smtpPassword||!smtpFrom||!/^\S+@\S+\.\S+$/.test(smtpSender)))throw new Error('Enabled SMTP requires a host, valid sender address, username and password.')
const meetingUploadDir=process.env.MEETING_UPLOAD_DIR||path.resolve(uploadDir,'meetings')
export const config={port,collabPort,environment,trustProxyHops,frontendOrigin:configuredFrontendOrigins[0],frontendOrigins:[...new Set([...configuredFrontendOrigins,...(environment==='production'?[]:localFrontendOrigins)])],exposeLoginDirectory:process.env.EXPOSE_LOGIN_DIRECTORY==='true'&&environment!=='production',aiResearchUrl:process.env.AI_RESEARCH_URL||'http://127.0.0.1:8100',felixIndexIntervalMs:Number(process.env.FELIX_INDEX_INTERVAL_MS||5000),felixIndexReconcileMs:Number(process.env.FELIX_INDEX_RECONCILE_MS||300000),felixIndexTimeoutMs:Number(process.env.FELIX_INDEX_TIMEOUT_MS||360000),databaseUrl:process.env.DATABASE_URL,databaseSsl:process.env.DATABASE_SSL==='true',jwtSecret:process.env.JWT_SECRET,jwtExpiresIn:process.env.JWT_EXPIRES_IN||'8h',uploadDir,documentStoragePath:process.env.DOCUMENT_STORAGE_PATH||uploadDir,meetingUploadDir,maxUploadMb,smtp:{enabled:smtpEnabled,host:smtpHost,port:smtpPort,secure:process.env.SMTP_SECURE==='true',user:smtpUser,password:smtpPassword,from:smtpFrom}}
