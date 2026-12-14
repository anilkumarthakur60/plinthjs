import { DynamoDbStore } from './dynamodb-store'
import { fakeDynamoDb } from './fake-dynamodb'
import { fakeMongoCollection } from './fake-mongo'
import { MongoDbStore } from './mongodb-store'
import { contract } from './store-contract'

contract('dynamodb (modelled)', async () => ({ store: new DynamoDbStore(fakeDynamoDb()) }), false)
contract('mongodb (modelled)', async () => ({ store: new MongoDbStore(fakeMongoCollection()) }))
