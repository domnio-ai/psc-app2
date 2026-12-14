import {z} from 'zod'

export const officialEmailSchema=z.string().trim().email().max(255).transform(email=>email.toLowerCase())

export async function assertUniqueAccountEmail(client,email,userId=null){
  const duplicate=(await client.query(
    'SELECT 1 FROM users WHERE lower(email)=lower($1) AND ($2::uuid IS NULL OR id<>$2) LIMIT 1',
    [email,userId],
  )).rowCount>0
  if(duplicate)throw Object.assign(new Error('An account already exists for this email address.'),{code:'USER_EMAIL_CONFLICT',statusCode:409})
}
