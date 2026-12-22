import dotenv from 'dotenv';

const shouldOverrideLocalEnv = process.env.NODE_ENV !== 'production';

dotenv.config({
  override: shouldOverrideLocalEnv,
});
