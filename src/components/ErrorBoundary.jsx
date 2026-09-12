import { Component } from 'react'

/**
 * 兜底错误边界：任何渲染异常都退化为可读的提示，
 * 而不是让整页变成无法操作的空白。
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fatal">
          <h2>页面出错了</h2>
          <p className="fatal-msg">{this.state.error?.message || String(this.state.error)}</p>
          <p className="fatal-tip">
            你已录入的报点已自动保存在浏览器本地，刷新页面即可继续。若问题反复出现，请把上面的错误信息反馈给维护者。
          </p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            刷新页面
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
