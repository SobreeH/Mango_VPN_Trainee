import type { AuthDirectoryMode, RoleName } from '@mango/shared';

export interface DirectoryAuthResult {
  externalId: string;
  username: string;
  email: string;
  role: RoleName;
  isActive: boolean;
}

export interface UserDirectoryAdapter {
  readonly source: AuthDirectoryMode;
  authenticate(username: string, password: string): Promise<DirectoryAuthResult | null>;
}
