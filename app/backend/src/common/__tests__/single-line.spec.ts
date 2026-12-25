import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserDto } from '../../modules/user/dto/create-user.dto';
import { UpdateUserDto } from '../../modules/user/dto/update-user.dto';
import { AdminCreateUserDto } from '../../modules/admin/dto/create-user.dto';

const failed = async (cls: new () => object, body: object) =>
  (await validate(plainToInstance(cls, body))).map((e) => e.property);

describe('SingleLine names', () => {
  const account = { email: 'a@example.com', password: 'password123' };

  it.each(['ann\n\nYour account was locked', 'a\rb', 'a\tb', 'a\u0000b', 'an\u200bn', 'a\u202eb', 'a\u2028b'])(
    'refuses %j wherever a name is set',
    async (name) => {
      expect(await failed(CreateUserDto, { ...account, username: name })).toEqual(['username']);
      expect(await failed(AdminCreateUserDto, { email: account.email, username: name, name })).toEqual([
        'username',
        'name',
      ]);
      expect(await failed(UpdateUserDto, { name })).toEqual(['name']);
    },
  );

  it.each(['ann', 'Jiří Dvořák', 'ann.b', '田中 太郎', '😀'])('accepts %j', async (name) => {
    expect(await failed(CreateUserDto, { ...account, username: name })).toEqual([]);
    expect(await failed(UpdateUserDto, { name })).toEqual([]);
  });

  it('a username is never blank, comes without the spaces around it, and does not look like an address', async () => {
    for (const cls of [CreateUserDto, AdminCreateUserDto]) {
      const rest = cls === CreateUserDto ? account : { email: account.email };
      for (const username of ['', '   ', '\u00a0', 'ann@example.com'])
        expect(await failed(cls, { ...rest, username })).toEqual(['username']);
      expect(plainToInstance(cls as new () => { username: string }, { ...rest, username: ' ann ' }).username).toBe(
        'ann',
      );
    }
  });

  it('a name can still be left out or cleared', async () => {
    expect(await failed(UpdateUserDto, {})).toEqual([]);
    expect(await failed(UpdateUserDto, { name: '' })).toEqual([]);
  });
});
