import { SetMetadata } from '@nestjs/common';
export const IS_PUBLIC_KEY = 'revhub:isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
