import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { asMock } from '../../../common/__tests__/test-utils';
import { QuoteController } from '../quote.controller';
import { QuoteService } from '../quote.service';

describe('QuoteController', () => {
  let controller: QuoteController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [QuoteController],
      providers: [
        {
          provide: QuoteService,
          useValue: { findAll: jest.fn(), findById: jest.fn(), findRandom: jest.fn() },
        },
      ],
    }).compile();
    controller = module.get<QuoteController>(QuoteController);
  });

  it('an empty author takes it away, one left out stays', async () => {
    const update = jest.fn(async (id: number, data: object) => ({ id, ...data }));
    const ctrl = new QuoteController(asMock<QuoteService>({ update }));
    await ctrl.update(1, { text: 'q', author: ' ' });
    await ctrl.update(1, { text: 'q' });
    expect(update.mock.calls.map((c) => c[1])).toEqual([{ text: 'q', author: null }, { text: 'q' }]);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
