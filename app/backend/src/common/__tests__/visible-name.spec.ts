import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { IsOptional, validateSync } from 'class-validator';
import { VisibleName } from '../visible-name';

class Dto {
  @VisibleName(5)
  name!: string;

  @IsOptional()
  @VisibleName(5)
  title?: string;
}

const check = (body: object) => {
  const dto = plainToInstance(Dto, body);
  return { dto, errors: validateSync(dto).flatMap((e) => Object.values(e.constraints ?? {})) };
};

describe('VisibleName', () => {
  it('drops the spaces around it, before the length counts', () => {
    const { dto, errors } = check({ name: '  Garden'.slice(0, 7) + '  ', title: ' a b ' });
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ name: 'Garde', title: 'a b' });
  });

  it.each(['', '   ', '\t\n', '\u00a0\u3000', '\u200b', ' \u200b\u2060 '])('refuses a blank one: %j', (name) => {
    expect(check({ name }).errors).toEqual(['name should not be empty']);
    expect(check({ name: 'x', title: name }).errors).toEqual(['title should not be empty']);
  });

  it('takes any script and emoji', () => {
    for (const name of ['é', '庭', '🌱', '-', '👩‍🌾']) expect(check({ name }).errors).toEqual([]);
  });

  it('refuses what is no text, and too long a text', () => {
    expect(check({ name: 5 }).errors).toContain('name must be a string');
    expect(check({ name: 'abcdef' }).errors).toEqual(['name must be shorter than or equal to 5 characters']);
  });
});
