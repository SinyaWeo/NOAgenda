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

  it.each(['ann', 'Jiří Dvořák', 'ann.b@corp', '田中 太郎', '😀'])('accepts %j', async (name) => {
    expect(await failed(CreateUserDto, { ...account, username: name })).toEqual([]);
    expect(await failed(UpdateUserDto, { name })).toEqual([]);
  });

  it('a name can still be left out or cleared', async () => {
    expect(await failed(UpdateUserDto, {})).toEqual([]);
    expect(await failed(UpdateUserDto, { name: '' })).toEqual([]);
  });
});
