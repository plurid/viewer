import { readColumnar } from '../../../domain/previews/records/columnar';
import { receiveBinary } from '../binary/receive';
receiveBinary(readColumnar);
