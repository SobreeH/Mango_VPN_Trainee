import type { DirectoryAuthResult, UserDirectoryAdapter } from './user-directory.interface.js';

export class ExternalDirectoryNotImplementedError extends Error {
  public readonly statusCode = 501;

  constructor(message: string) {
    super(message);
    this.name = 'ExternalDirectoryNotImplementedError';
  }
}

export class ExternalCompanyUserDirectory implements UserDirectoryAdapter {
  readonly source = 'external_db' as const;
  private readonly companyDbUrl: string;

  constructor(companyDbUrl?: string) {
    const trimmed = companyDbUrl?.trim();
    if (!trimmed) {
      throw new Error(
        'COMPANY_DB_URL is required when initializing ExternalCompanyUserDirectory (AUTH_DIRECTORY_MODE=external_db)',
      );
    }
    this.companyDbUrl = trimmed;
  }

  async authenticate(_username: string, _password: string): Promise<DirectoryAuthResult | null> {
    throw new ExternalDirectoryNotImplementedError(
      `External company directory adapter is not yet wired to your company database (${this.companyDbUrl.replace(/:[^:@/]+@/, ':***@')}). ` +
        'Implement ExternalCompanyUserDirectory.authenticate() in Sobree/api/src/modules/auth/directory/external-company.directory.ts ' +
        'to query your company login table and map the user to DirectoryAuthResult.',
    );
  }
}
