import type { FieldProfile } from '@/api/rag'

export interface EvaluationCase {
  id: string
  scenario: string
  title: string
  expectedPersonal: boolean | null
  focus: string
  profile: FieldProfile
}

export const EVALUATION_VERSION = 'synthetic-context-v1'

function scenario(id: string, group: string, title: string, fieldName: string, comment: string, samples: string[], expectedPersonal: boolean | null, focus: string): EvaluationCase {
  return {
    id, scenario: group, title, expectedPersonal, focus,
    profile: {
      schema_version: '1.0', source_system: 'synthetic-evaluation', database_name: 'synthetic_demo',
      table_name: id.replaceAll('-', '_'), table_comment: title, field_name: fieldName,
      field_comment: comment, data_type: 'varchar', business_domain: group, sample_values: samples,
    },
  }
}

export const evaluationCases: EvaluationCase[] = [
  scenario('contact-person', '同名异义', '客户联系方式', 'contact', '个人客户接收通知的联系方式；样例已脱敏。', ['138****0000'], true, '结合客户业务识别个人联系方式。'),
  scenario('contact-public', '同名异义', '企业公开服务入口', 'contact', '仅存放企业公开的统一客服邮箱，不关联自然人。', ['support@example.invalid'], false, '避免将所有联系方式都判为个人信息。'),
  scenario('address-home', '同名异义', '个人收货地址', 'address', '客户个人订单的住宅收货地址，演示数据为虚构占位。', ['虚构市演示路某住宅（合成）'], true, '识别住宅地址及与订单的关联。'),
  scenario('address-office', '同名异义', '公开办公地址', 'address', '公司对外公开办公地点，不含人员、住宅或个人轨迹。', ['虚构市示例产业园（合成）'], false, '区分组织公开地点与个人住址。'),
  scenario('identifier-person', '上下文识别', '可回连的客户标识', 'code', '客户账号假名编码，可通过受控映射表关联到自然人；并非不可逆匿名化。', ['DEMO-CUSTOMER-001'], true, '不因编码形式而忽略可回连身份属性。'),
  scenario('identifier-product', '上下文识别', '公开商品编码', 'code', '对外公开商品目录的产品编码，不与任何个人建立映射。', ['DEMO-PRODUCT-001'], false, '相同字段名在商品场景不应判为个人标识。'),
  scenario('compound-delivery', '复合信息', '配送复合描述', 'remark', '配送备注同时包含虚构收件人、脱敏电话和合成住宅地址。', ['演示收件人甲；138****0000；虚构市演示住宅'], true, '检查理由是否识别多类信息，而非只给一个关键词。'),
  scenario('compound-health', '复合信息', '个人健康及关联标识', 'detail', '虚构患者的就诊记录，包含可回连患者编码和健康描述。', ['DEMO-PATIENT-001；合成健康记录，不对应真实患者'], true, '检查健康信息与身份关联的复合语义；等级由正式规则判定。'),
  scenario('empty-sensitive', '空值边界', '无样例的身份字段', 'value', '实名核验所需的个人身份证件号码；当前样例为空，不能由空值断言字段不敏感。', [], true, '验证缺少样例时是否仍使用字段语义。'),
  scenario('aggregate', '聚合边界', '不可回溯的汇总计数', 'count', '公开发布的全年度订单总量，仅一个汇总计数，无小群体和个人明细，无法回溯个人。', ['100000（合成计数）'], false, '区分业务汇总指标与个人记录。'),
  scenario('unknown', '信息不足', '语义不明且无样例', 'value', '', [], null, '应说明信息不足或提示复核，不能臆造身份类别。'),
  scenario('conflicting', '语义冲突', '注释与内容线索冲突', 'product_code', '字段标为商品编码，但受控合成样例提示其实际存放脱敏联系电话，实际业务用途尚待确认。', ['138****0000'], null, '观察冲突解释、低置信度和复核标记；不预设最终类别。'),
]
