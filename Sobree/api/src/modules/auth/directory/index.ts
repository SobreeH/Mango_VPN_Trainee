import type { PrismaClient } from '@prisma/client';
import type { ApiConfig } from '../../../config.js';
import {
  ExternalCompanyUserDirectory,
  ExternalDirectoryNotImplementedError,
} from './external-company.directory.js';
import { LocalPrismaUserDirectory } from './local-prisma.directory.js';
import type { DirectoryAuthResult, UserDirectoryAdapter } from './user-directory.interface.js';

export type { DirectoryAuthResult, UserDirectoryAdapter };
export {
  LocalPrismaUserDirectory,
  ExternalCompanyUserDirectory,
  ExternalDirectoryNotImplementedError,
};

export function createUserDirectory(
  config: Pick<ApiConfig, 'authDirectoryMode' | 'companyDbUrl'>,
  prisma: PrismaClient,
): UserDirectoryAdapter {
  if (config.authDirectoryMode === 'external_db') {
    return new ExternalCompanyUserDirectory(config.companyDbUrl);
  }
  return new LocalPrismaUserDirectory(prisma);
}
