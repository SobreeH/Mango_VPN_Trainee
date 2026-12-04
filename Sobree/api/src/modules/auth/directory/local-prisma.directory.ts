import type { PrismaClient } from '@prisma/client';
import type { RoleName } from '@mango/shared';
import bcrypt from 'bcryptjs';
import type { DirectoryAuthResult, UserDirectoryAdapter } from './user-directory.interface.js';

export class LocalPrismaUserDirectory implements UserDirectoryAdapter {
  readonly source = 'local_prisma' as const;

  constructor(private readonly prisma: PrismaClient) {}

  async authenticate(username: string, password: string): Promise<DirectoryAuthResult | null> {
    const user = await this.prisma.user.findUnique({
      where: { username },
      include: { role: true },
    });

    if (!user) {
      return null;
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      return null;
    }

    return {
      externalId: user.externalId ?? user.id,
      username: user.username,
      email: user.email,
      role: user.role.name as RoleName,
      isActive: user.isActive,
    };
  }
}
